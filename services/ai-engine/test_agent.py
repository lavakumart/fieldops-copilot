"""Offline tests for the drafting agent: a fake model, fake tools, and the state kept in memory."""
import tempfile
import unittest
from contextlib import redirect_stderr
from io import StringIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import httpx2
from fastapi.testclient import TestClient
from langgraph.checkpoint.memory import InMemorySaver

import agent
import server
import tracing
from ask import NOT_VERIFIED, AskError, Citation

ROWS = [("m.pdf", 5, "Always disconnect and lock out power first."), ("m.pdf", 6, "Check the coupling alignment.")]
PUMP = agent.Equipment(tag="P-101", type="Centrifugal pump")
RUN = "0b0e7c1e-0000-4000-8000-000000000001"
TOKEN = "Bearer secret-agent-token"


def reply(covered=True, task="1. Lock out power.", quote="disconnect and lock out power", rationale="Safety first [1]."):
    citations = [Citation(number=1, file="m.pdf", page=5, quote=quote)] if covered else []
    return agent.Draft(covered=covered, task=task, priority="high", rationale=rationale, citations=citations)


class AgentTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.saver = InMemorySaver()
        self.replies, self.requests, self.calls = [], [], []
        self.order, self.tool_failure = None, None
        fake_client = SimpleNamespace(with_options=lambda **_: SimpleNamespace(
            chat=SimpleNamespace(completions=SimpleNamespace(parse=self.parse))))
        self.enterContext(redirect_stderr(StringIO()))
        for target, name, value in ((tracing, "TRACE_DIR", Path(folder.name)), (agent, "client", fake_client),
                                    (agent, "DRAFT_MODELS", ["a", "b"]), (agent, "use_tool", self.tool),
                                    (agent, "retrieve", self.retrieve),
                                    (agent, "search_extracts", lambda *_: [("m.pdf", 9, "Isolate the pump first.")]),
                                    (agent, "continued", lambda _: [("m.pdf", 6, "3. Screw the plug back.")]),
                                    (agent, "_graph", agent.build(self.saver))):
            self.enterContext(patch.object(target, name, value))

    def retrieve(self, question, trace):
        self.query = question
        return ROWS

    def parse(self, messages, **_):
        self.requests.append(messages[1]["content"])
        step = self.replies.pop(0)
        if isinstance(step, Exception):
            raise step
        return SimpleNamespace(usage=None, choices=[SimpleNamespace(message=SimpleNamespace(parsed=step))])

    def tool(self, name, arguments, caller):
        """Stands in for the MCP server and NestJS."""
        self.calls.append(name)
        self.assertEqual(caller.authorization, TOKEN)
        if self.tool_failure:
            raise self.tool_failure
        if name == "create_draft":
            self.order = {"id": "7", "version": 1, "status": "draft", "rejection_reason": None, **arguments}
        elif name == "revise_draft":
            self.assertEqual(arguments["version"], self.order["version"])
            changes = {k: v for k, v in arguments.items() if k not in ("work_order_id", "version")}
            self.order = self.order | changes | {"version": self.order["version"] + 1}
        return dict(self.order)

    def start(self):
        return agent.start(RUN, PUMP, "It vibrates", TOKEN)

    def resume(self):
        return agent.resume(RUN, "7", PUMP, TOKEN)

    def saved_steps(self):
        return list(self.saver.list({"configurable": {"thread_id": RUN}}))

    def next_step(self):
        return agent._graph.get_state({"configurable": {"thread_id": RUN}}).next

    def test_drafts_saves_and_pauses(self):
        self.replies = [reply()]
        self.assertIsNone(self.start())
        self.assertEqual(self.calls, ["create_draft"])
        self.assertEqual(self.order["citations"], [{"file": "m.pdf", "page": 5, "quote": "disconnect and lock out power"}])
        self.assertEqual(self.next_step(), ("wait",))
        self.assertIn("P-101, Centrifugal pump", self.requests[0])
        self.assertIn("Isolate the pump first.", self.requests[0])  # the safety warnings are always there
        self.assertEqual(tracing.load()[-1]["outcome"], "drafted")

    def test_the_token_is_not_saved(self):
        self.replies = [reply()]
        self.start()
        self.assertIn("It vibrates", repr(self.saved_steps()))
        everything = repr(self.saved_steps()) + repr(dict(self.saver.storage)) + repr(self.saver.blobs) + repr(self.saver.writes)
        self.assertNotIn("secret-agent-token", everything)

    def test_revises_after_a_rejection_then_ends_after_approval(self):
        self.replies = [reply(), reply(task="1. Lock out.\n2. Check the coupling.")]
        self.start()
        self.order |= {"status": "rejected", "rejection_reason": "Add the coupling", "version": 5, "task": "Edited by hand"}
        self.assertIsNone(self.resume())
        self.assertEqual(self.order["task"], "1. Lock out.\n2. Check the coupling.")
        self.assertIn("Reason for the rejection: Add the coupling", self.requests[1])
        self.assertIn("Edited by hand", self.requests[1])  # what a person changed is not lost
        self.assertIn("Add the coupling", self.query)
        self.assertEqual(self.next_step(), ("wait",))
        self.order |= {"status": "approved"}
        self.resume()
        self.assertEqual(self.calls, ["create_draft", "get_work_order", "revise_draft", "get_work_order"])
        self.assertEqual(self.saved_steps(), [])

    def test_waking_it_without_a_decision_changes_nothing(self):
        self.replies = [reply()]
        self.start()
        for status in ("draft", "pending_approval"):
            self.order |= {"status": status}
            self.resume()
            self.assertEqual(self.next_step(), ("wait",))
        self.assertEqual(self.order["version"], 1)
        self.assertEqual(len(self.requests), 1)

    def test_the_next_page_of_a_procedure_is_included(self):
        self.replies = [reply()]
        self.start()
        self.assertIn("[file: m.pdf, page: 6]\n3. Screw the plug back.", self.requests[0])

    def test_refuses_to_restore_power_during_a_repair(self):
        unsafe = "1. Lock out.\n2. Unlock power to the driver and jog it.\n3. Check the bearings."
        self.replies = [reply(task=unsafe), reply()]
        self.assertIsNone(agent.start(RUN, PUMP, "It started vibrating", TOKEN))
        self.assertNotIn("Unlock", self.order["task"])  # the second model's draft was used
        self.replies = [reply(task=unsafe), reply(task=unsafe)]
        self.assertEqual(agent.start("another-run", PUMP, "It vibrates", TOKEN), NOT_VERIFIED)

    def test_the_lockout_must_come_before_work_on_the_equipment(self):
        for task, fault in (
                ("1. Take vibration readings while the pump runs.\n2. Lock out power.\n3. Adjust the coupling.", None),
                ("1. Make sure that the pump is isolated before you open drain valves.\n2. Disconnect and lock out power.", None),
                ("1. Check the bearing temperature with a thermometer. Do not touch the bearing.", None),
                ("1. Check the packing and replace as service indicates.\n2. Lock out power.", "Step 1"),
                ("1. Take vibration readings.\n2. Unbolt the piping.\n3. Lock out power.", "Step 2"),
                ("1. Before you drain the oil, remove the vent.\n2. Lock out power.", "Step 1"),
                ("1. Make sure that the parts are properly centered.", "no lockout step")):
            with self.subTest(task):
                found = agent.lockout_fault(task)
                self.assertIn(fault, found) if fault else self.assertIsNone(found)

    def test_a_draft_without_the_lockout_first_is_corrected_or_refused(self):
        unsafe = reply(task="1. Remove the old packing.\n2. Lock out power.")
        self.replies = [unsafe, reply()]
        self.assertIsNone(self.start())
        self.assertEqual(self.order["task"], "1. Lock out power.")
        self.assertEqual([m["model"] for m in tracing.load()[-1]["models"]], ["a", "a"])  # the same model corrects it
        self.replies = [unsafe, unsafe, unsafe]  # a, a again, then b
        self.assertEqual(agent.start("another-run", PUMP, "It leaks", TOKEN), agent.NO_LOCKOUT)
        self.assertEqual((self.calls, self.replies), (["create_draft"], []))
        self.assertEqual(tracing.load()[-1]["outcome"], "no lockout")

    def test_may_restore_power_to_check_the_rotation(self):
        self.replies = [reply(task="1. Unlock power to the driver.\n2. Jog the driver.\n3. Lock out power.")]
        with patch.object(agent, "continued", lambda _: [("m.pdf", 26, "1. Unlock power. 2. Jog the driver.")]):
            self.assertIsNone(agent.start(RUN, PUMP, "Check the direction of rotation", TOKEN))
            self.assertIn("page: 26", self.requests[0])
            self.replies = [reply()]
            agent.start("another-run", PUMP, "Lock out the power and check the bearings", TOKEN)
            self.assertNotIn("page: 26", self.requests[1])  # a repair never sees the first-start check

    def test_steps_for_the_other_kind_of_shaft_seal_are_left_out(self):
        seal, packing, both = (("m.pdf", 7, text) for text in (
            "Keep the mechanical\nseal clean.", "Remove the old packing.", "Parts: packing, mechanical seal."))
        rows = [*ROWS, seal, packing, both]
        for problem, name, dropped in (("The mechanical seal leaks.", "mechanical seal", packing),
                                       ("The packed stuffing box leaks.", "packing", seal),
                                       ("The shaft seal leaks.", None, None),
                                       ("Replace the packing with a mechanical seal.", None, None)):
            with self.subTest(problem):
                self.assertEqual(agent.one_seal(problem, rows), (name, [row for row in rows if row != dropped]))
        self.replies = [reply()]
        with patch.object(agent, "retrieve", lambda *_: rows):
            agent.write_draft(PUMP, "The mechanical seal leaks.")
        self.assertIn(seal[2], self.requests[0])
        self.assertNotIn(packing[2], self.requests[0])

    def test_no_draft_without_a_source(self):
        self.replies = [reply(covered=False, rationale="Not in the manual.")]
        self.assertEqual(self.start(), "Not in the manual.")
        self.replies = [reply(quote="an invented quote"), reply(quote="another invented one")]
        self.assertEqual(self.start(), NOT_VERIFIED)
        self.assertEqual((self.calls, self.saved_steps()), ([], []))

    def test_a_revision_the_manual_does_not_cover_leaves_the_order(self):
        self.replies = [reply(), reply(covered=False, rationale="Not in the manual.")]
        self.start()
        self.order |= {"status": "rejected", "rejection_reason": "Paint it"}
        self.assertEqual(self.resume(), "Not in the manual.")
        self.assertEqual((self.order["version"], self.next_step()), (1, ("wait",)))

    def test_task_steps_are_tidied(self):
        self.assertEqual(agent.tidy("1. Lock out power [1]. 2. Set the gap to 0.015 in. on 2. Then stop [2, 3].\n3. Check it."),
                         "1. Lock out power.\n2. Set the gap to 0.015 in. on 2. Then stop.\n3. Check it.")

    def test_the_next_model_takes_over(self):
        self.replies = [httpx2.ReadTimeout("slow"), reply()]
        self.assertIsNone(self.start())
        self.assertEqual([m["outcome"] for m in tracing.load()[-1]["models"]], ["failed: ReadTimeout", "drafted"])
        self.replies = [httpx2.ReadTimeout("slow")] * 2
        with self.assertRaisesRegex(AskError, "No Gemini model"):
            agent.start(RUN[:-1] + "2", PUMP, "It vibrates", TOKEN)
        self.assertEqual(list(self.saver.list({"configurable": {"thread_id": RUN[:-1] + "2"}})), [])

    def test_a_run_whose_save_failed_can_go_on(self):
        self.replies = [reply(), reply(task="1. Lock out, 2nd")]
        self.tool_failure = AskError("The work-order tools are not available.")
        with self.assertRaises(AskError):
            self.start()
        # NestJS had saved the draft, but the answer was lost. Later the order is rejected.
        self.tool_failure = None
        self.order = {"id": "7", "version": 3, "status": "rejected", "rejection_reason": "x", "task": "1st", "priority": "low"}
        self.assertIsNone(self.resume())
        self.assertEqual((self.order["task"], self.order["version"]), ("1. Lock out, 2nd", 4))

    def test_an_unknown_run_is_explained(self):
        with self.assertRaisesRegex(AskError, "no longer has this draft"):
            self.resume()

    def test_routes(self):
        http = TestClient(server.app)
        body = {"run": RUN, "equipment": PUMP.model_dump(), "problem": "It vibrates"}
        self.replies = [reply()]
        self.assertEqual(http.post("/api/drafts", json=body).status_code, 422)  # no token
        response = http.post("/api/drafts", json=body, headers={"Authorization": TOKEN})
        self.assertEqual((response.status_code, response.json()), (200, {"message": None}))
        response = http.post(f"/api/drafts/{RUN[:-1]}9/resume", headers={"Authorization": TOKEN},
                             json={"work_order_id": "7", "equipment": PUMP.model_dump()})
        self.assertEqual(response.status_code, 503)
        self.assertIn("no longer has this draft", response.json()["detail"])


class ToolTest(unittest.TestCase):
    def test_tools_not_running(self):
        with patch.object(agent, "MCP_URL", "http://127.0.0.1:9/mcp"), redirect_stderr(StringIO()), \
                self.assertRaisesRegex(AskError, "tools are not available"):
            agent.use_tool("get_work_order", {"work_order_id": "7"}, agent.Caller(TOKEN))


if __name__ == "__main__":
    unittest.main()

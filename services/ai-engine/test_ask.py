"""Offline tests for citation checking. Run: python -m unittest"""
import asyncio
import tempfile
import threading
import time
import unittest
from contextlib import redirect_stderr
from io import StringIO
from pathlib import Path
from unittest.mock import patch

import httpx2

import ask
import server
import tracing
from ask import Citation, Reply, verify

ROWS = [("m.pdf", 5, "Always disconnect\n and lock out power – first."), ("m.pdf", 6, "Check the bearings.")]


def cite(quote, page=5, file="m.pdf", number=1):
    return Citation(number=number, file=file, page=page, quote=quote)


def run(answer, *citations):
    return verify(Reply(covered=True, answer=answer, citations=list(citations)), ROWS)


class VerifyTest(unittest.TestCase):
    def test_keeps_exact_quote_despite_spacing_and_dashes(self):
        good = cite("disconnect and lock out power - first")
        self.assertEqual(run("Do it [1].", good), ("Do it [1].", [good]))

    def test_drops_bad_citations(self):
        for bad in (cite("Check the bearings."),            # right text, wrong page
                    cite("disconnect and lock out", 9),     # page not retrieved
                    cite("disconnect and lock out", file="x.pdf"),
                    cite("open the valve completely"),      # invented
                    cite("lock"), cite("")):                # too short
            with self.subTest(bad):
                self.assertEqual(run("Do it [1].", bad), ("Do it.", []))

    def test_quote_with_skipped_words(self):
        text = "Stop the pump first. Close both valves. Never open the drain while it is hot."
        for quote in ("Stop the pump first... Never open the drain", "Stop the pump first \u2026 Close both valves", "Close both valves..."):
            self.assertTrue(ask.quoted(quote, text), quote)
        for quote in ("Never open the drain... Stop the pump first",  # wrong order
                      "Stop the pump first... open every valve now",   # one piece invented
                      "Stop the pump first... hot", "..."):             # a piece too short to mean anything
            self.assertFalse(ask.quoted(quote, text), quote)

    def test_renumbers_markers(self):
        answer, kept = run("A [1], B [2], C [1, 2].", cite("made up quote here"), cite("Check the bearings.", 6, number=2))
        self.assertEqual(answer, "A, B [1], C [1].")
        self.assertEqual(len(kept), 1)


class StreamTest(unittest.TestCase):
    """Fake models: a string is sent as text, a Reply ends the reply, an exception is raised."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        traces = patch.object(tracing, "TRACE_DIR", Path(folder.name))
        traces.start()
        self.addCleanup(traces.stop)

    def events(self, *models):
        replies = iter(models)

        def fake(model, messages, attempt):
            for step in next(replies):
                if isinstance(step, Exception):
                    raise step
                if isinstance(step, Reply):
                    return step
                yield step

        with patch.object(ask, "stream_reply", fake), patch.object(ask, "search", lambda q, **_: ROWS), \
                patch.object(ask, "search_extracts", lambda *args: []), \
                patch.object(ask, "CHAT_MODELS", ["m"] * len(models)), redirect_stderr(StringIO()):
            return "".join(server.answer_events("q"))

    def names(self, text):
        return [line[7:] for line in text.splitlines() if line.startswith("event: ")]

    good = Reply(covered=True, answer="Lock out [1].", citations=[cite("disconnect and lock out power")])
    bad = Reply(covered=True, answer="Lock out [1].", citations=[cite("this quote is made up")])

    def test_answer_is_read_from_unfinished_json(self):
        full = '{"covered": true, "answer": "Stay \\"clear\\" \\u2013 below 32\\u00b0F", "citations": []}'
        answer = 'Stay "clear" – below 32°F'
        seen = [ask.partial_answer(full[:i]) for i in range(len(full) + 1)]
        self.assertEqual(seen[-1], answer)
        self.assertTrue(all(answer.startswith(part) for part in seen))
        self.assertGreater(len(set(seen)), 10)

    def test_text_then_checked_result(self):
        text = self.events(["Lock ", "out [1].", self.good])
        self.assertEqual(self.names(text), ["delta", "delta", "result"])
        self.assertIn('"retrieved"', text)

    def test_failure_midway_resets_and_uses_the_next_model(self):
        text = self.events(["Lo", httpx2.ReadTimeout("slow")], ["Lock out [1].", self.good])
        self.assertEqual(self.names(text), ["delta", "reset", "delta", "result"])

    def test_unverified_text_is_replaced(self):
        text = self.events(["Lock out [1].", self.bad])
        self.assertEqual(self.names(text), ["delta", "result"])
        self.assertIn(ask.NOT_VERIFIED, text)

    def test_errors_end_the_stream_with_a_message(self):
        text = self.events([httpx2.ConnectError("down")])
        self.assertEqual(self.names(text), ["error"])
        self.assertIn("No Gemini model is available", text)
        text = self.events([KeyError("secret detail")])
        self.assertEqual(self.names(text), ["error"])
        self.assertNotIn("secret detail", text)

    def test_trace_shows_each_model_and_its_raw_reply(self):
        self.events(["Lo", httpx2.ReadTimeout("slow")], ["Lock out [1].", self.bad], ["Lock out [1].", self.good])
        [trace] = tracing.load()
        self.assertEqual((trace["question"], trace["source"], trace["outcome"]), ("q", "chat", "answered"))
        self.assertEqual([m["outcome"] for m in trace["models"]],
                         ["failed: ReadTimeout", "no verifiable citation", "answered"])
        self.assertEqual(trace["models"][1]["reply"]["citations"][0]["quote"], "this quote is made up")
        self.assertTrue(all(m["first_text_ms"] is not None for m in trace["models"]))
        self.assertEqual(trace["dropped_citations"], 1)
        self.assertEqual(trace["passages"][0], {"kind": "text", "file": "m.pdf", "page": 5})
        self.assertIn("answered", tracing.summary(trace))

    def test_trace_outcomes(self):
        refusal = Reply(covered=False, answer="Not in the manuals.", citations=[])
        for steps, outcome in (([refusal], "not covered"), ([self.bad], "not verified"),
                               ([httpx2.ConnectError("down")], "error"), ([KeyError("secret detail")], "error")):
            self.events(steps)
            trace = tracing.load()[-1]
            self.assertEqual(trace["outcome"], outcome)
            self.assertNotIn("secret detail", str(trace))
            tracing.summary(trace)

    def test_trace_is_saved_when_the_caller_leaves(self):
        def slow(model, messages, attempt):
            yield "Lo"
            yield "ck"

        with patch.object(ask, "stream_reply", slow), patch.object(ask, "search", lambda q, **_: ROWS), \
                patch.object(ask, "search_extracts", lambda *args: []):
            events = ask.ask_stream("q")
            next(events)
            events.close()
        [trace] = tracing.load()
        self.assertEqual((trace["outcome"], trace["models"][0]["outcome"]), ("stopped", "stopped"))
        self.assertIn("ms", trace["models"][0])

    def test_answer_survives_a_trace_that_cannot_be_saved(self):
        with patch.object(Path, "mkdir", side_effect=OSError("disk full")):
            text = self.events(["Lock out [1].", self.good])
        self.assertEqual(self.names(text), ["delta", "result"])

    def test_generator_is_closed_when_the_caller_leaves(self):
        closed = threading.Event()

        def endless(question):
            try:
                while True:
                    yield "delta", {"text": "x"}
                    time.sleep(0.01)
            finally:
                closed.set()

        async def call():
            first_text = asyncio.Event()

            async def send(message):
                if message.get("body"):
                    first_text.set()

            async def receive():
                await first_text.wait()
                return {"type": "http.disconnect"}

            scope = {"type": "http", "asgi": {"spec_version": "2.3"}}
            await asyncio.wait_for(server.AnswerStream("q")(scope, receive, send), 5)
            return closed.is_set()

        with patch.object(server, "ask_stream", endless):
            self.assertTrue(asyncio.run(call()))


if __name__ == "__main__":
    unittest.main()

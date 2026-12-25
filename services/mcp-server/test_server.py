"""Offline tests over real HTTP: MCP client -> this server -> a stand-in for NestJS."""
import json
import logging
import ssl
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch

import httpx2
import uvicorn
from mcp import Client
from mcp.client.streamable_http import streamable_http_client

import server

QUOTE = {"file": "pump.pdf", "page": 29, "quote": "Check coupling alignment"}
DRAFT = {"equipment": "P-101", "task": "Check alignment", "priority": "high",
         "rationale": "Vibration [1]", "citations": [QUOTE]}
SAVED = {"id": "7", "version": 1, "status": "draft", "task": "Check alignment", "priority": "high",
         "equipment": {"tag": "P-101", "type": "Pump", "location": "A"}, "rationale": "Vibration [1]",
         "citations": [{"number": 1, **QUOTE}], "createdBy": "technician@fieldops.example",
         "history": [{"action": "created", "reason": None, "by": "technician@fieldops.example"}]}


logging.disable(logging.WARNING)  # expected refusals
TLS = ssl.create_default_context()  # shared: slow to create, and not used for http


class FakeApi(BaseHTTPRequestHandler):
    reply = (200, SAVED)
    calls = []

    def handle_any(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        FakeApi.calls.append((self.command, self.path, self.headers.get("Authorization"),
                              json.loads(body) if body else None))
        status, data = FakeApi.reply
        content = data if isinstance(data, bytes) else json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    do_GET = do_POST = do_PATCH = handle_any

    def log_message(self, *args):
        pass


class ToolTests(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls):
        cls.api = ThreadingHTTPServer(("127.0.0.1", 0), FakeApi)
        threading.Thread(target=cls.api.serve_forever, daemon=True).start()
        cls.mcp = uvicorn.Server(uvicorn.Config(server.app, port=0, log_level="error"))
        cls.thread = threading.Thread(target=cls.mcp.run, daemon=True)
        cls.thread.start()
        while not cls.mcp.started:
            time.sleep(0.02)
        cls.url = f"http://127.0.0.1:{cls.mcp.servers[0].sockets[0].getsockname()[1]}/mcp"

    @classmethod
    def tearDownClass(cls):
        cls.mcp.should_exit = True
        cls.thread.join(10)
        cls.api.shutdown()
        cls.api.server_close()

    def setUp(self):
        FakeApi.reply, FakeApi.calls = (200, SAVED), []
        self.enterContext(patch.object(server, "API_URL", f"http://127.0.0.1:{self.api.server_port}"))

    async def use(self, tool, arguments, token="agent-token"):
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        async with (httpx2.AsyncClient(headers=headers, verify=TLS) as http,
                    Client(streamable_http_client(self.url, http_client=http)) as client):
            return await client.call_tool(tool, arguments)

    async def refused(self, tool, arguments, expected, **options):
        result = await self.use(tool, arguments, **options)
        self.assertTrue(result.is_error)
        self.assertIn(expected, result.content[0].text)

    async def test_health_and_allowed_host_names(self):
        async with httpx2.AsyncClient(verify=TLS) as http:
            self.assertEqual((await http.get(self.url.replace("/mcp", "/health"))).json(), {"status": "ok"})
            other = await http.post(self.url, json={}, headers={"Host": "mcp-server:8001"})
            self.assertEqual(other.status_code, 421)
        hosts = server.allowed_hosts(" mcp-server, ").allowed_hosts
        self.assertEqual(hosts, ["127.0.0.1:*", "localhost:*", "[::1]:*", "mcp-server:*"])

    async def test_only_three_tools_and_none_that_decides(self):
        async with Client(self.url) as client:
            tools = (await client.list_tools()).tools
        self.assertEqual({t.name for t in tools}, {"create_draft", "revise_draft", "get_work_order"})

    async def test_create_passes_the_token_on_and_leaves_out_people(self):
        result = await self.use("create_draft", DRAFT)
        self.assertEqual(FakeApi.calls, [("POST", "/work-orders", "Bearer agent-token", DRAFT)])
        self.assertEqual(result.structured_content, {
            "id": "7", "version": 1, "status": "draft", **DRAFT, "rejection_reason": None})
        self.assertNotIn("@", result.content[0].text)

    async def test_revise_sends_only_the_changed_fields(self):
        await self.use("revise_draft", {"work_order_id": "7", "version": 3, "task": "Check bearings"})
        self.assertEqual(FakeApi.calls, [
            ("PATCH", "/work-orders/7", "Bearer agent-token", {"version": 3, "task": "Check bearings"})])

    async def test_the_last_rejection_reason_is_shown_only_while_rejected(self):
        history = [{"action": "rejected", "reason": "first"}, {"action": "rejected", "reason": "second"}]
        for status, expected in (("rejected", "second"), ("pending_approval", None)):
            FakeApi.reply = (200, SAVED | {"status": status, "history": history})
            result = await self.use("get_work_order", {"work_order_id": "7"})
            self.assertEqual(result.structured_content["rejection_reason"], expected)

    async def test_bad_arguments_never_reach_the_api(self):
        for work_order_id in ("../equipment", "7/approve", "7?x=1", "٧", "7\n", ""):
            await self.refused("get_work_order", {"work_order_id": work_order_id}, "work_order_id")
        await self.refused("create_draft", DRAFT | {"citations": []}, "citations")
        await self.refused("create_draft", DRAFT | {"priority": "urgent"}, "priority")
        self.assertEqual(FakeApi.calls, [])

    async def test_without_a_token_the_api_is_not_called(self):
        await self.refused("create_draft", DRAFT, "token is needed", token=None)
        self.assertEqual(FakeApi.calls, [])

    async def test_api_refusals_are_explained(self):
        for reply, expected in (
            ((400, {"message": "Source 1 was not found in the manual."}), "Source 1 was not found"),
            ((400, {"message": ["Describe the task.", "Unknown field"]}), "Describe the task.; Unknown field"),
            ((401, {"message": "Unauthorized"}), "not valid or has expired"),
            ((409, {"message": "This work order changed"}), "This work order changed"),
            ((500, {"message": "secret detail"}), server.UNAVAILABLE),
            ((502, b"<html>"), server.UNAVAILABLE),
        ):
            FakeApi.reply = reply
            await self.refused("create_draft", DRAFT, expected)

    async def test_api_not_running(self):
        with patch.object(server, "API_URL", "http://127.0.0.1:9"):
            await self.refused("get_work_order", {"work_order_id": "7"}, server.UNAVAILABLE)

    async def test_a_web_page_cannot_call_the_server(self):
        body = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
        async with httpx2.AsyncClient() as http:
            for headers in ({"Host": "evil.example"}, {"Origin": "https://evil.example"}):
                response = await http.post(self.url, json=body, headers={
                    "Accept": "application/json, text/event-stream", **headers})
                self.assertIn(response.status_code, (403, 421))


if __name__ == "__main__":
    unittest.main()

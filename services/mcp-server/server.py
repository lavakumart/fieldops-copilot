"""Work-order tools for the agent, over MCP. There is no tool to submit, approve or reject.

The caller sends the agent token it got from NestJS. This server passes it on and never stores it:
NestJS decides what the token may do. Nothing here reads the database.

Run from services/mcp-server:  python -m uvicorn server:app --port 8001
"""
import os
from typing import Annotated, Any, Literal

import httpx2
from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings
from pydantic import BaseModel, Field
from starlette.requests import Request
from starlette.responses import JSONResponse

API_URL = os.getenv("API_URL", "").strip() or "http://127.0.0.1:3000"
UNAVAILABLE = "The work-order service is not available. Try again in a minute."
http = httpx2.AsyncClient(timeout=10)  # shared, because setting one up takes about 0.2 s

# Digits only: the id becomes part of the address that is called.
WorkOrderId = Annotated[str, Field(pattern=r"^[0-9]{1,18}$")]
Equipment = Annotated[str, Field(max_length=50, description="Equipment tag, for example P-101")]
Task = Annotated[str, Field(min_length=1, max_length=4000, description="The work to do")]
Rationale = Annotated[str, Field(min_length=1, max_length=4000,
                                 description="Why the work is needed. [1] refers to the first citation")]
Priority = Literal["low", "medium", "high"]


class Citation(BaseModel):
    file: str = Field(max_length=255)
    page: int = Field(ge=1, description="PDF page")
    quote: str = Field(max_length=2000, description="Copied word for word from that page")


Citations = Annotated[list[Citation], Field(min_length=1, max_length=20)]


class WorkOrder(BaseModel):
    """What the agent needs to know. Names and email addresses are left out on purpose."""
    id: str
    version: int
    status: Literal["draft", "pending_approval", "approved", "rejected"]
    equipment: str
    task: str
    priority: Priority
    rationale: str
    citations: list[Citation]
    rejection_reason: str | None = Field(description="Set while the status is rejected")


mcp = MCPServer("fieldops-work-orders", instructions=(
    "Drafts maintenance work orders. A technician submits a draft and a supervisor approves it; "
    "these tools cannot do either."))


async def call(ctx: Context, method: str, path: str, body: dict[str, Any] | None = None) -> WorkOrder:
    token = (ctx.headers or {}).get("authorization")
    if not token:
        raise ToolError("An access token is needed.")
    try:
        response = await http.request(method, API_URL + path, json=body, headers={"Authorization": token})
        data = response.json()
    except (httpx2.HTTPError, ValueError):  # ValueError: the reply is not JSON
        raise ToolError(UNAVAILABLE)
    if response.status_code == 401:
        raise ToolError("The access token is not valid or has expired.")
    if response.status_code >= 500:
        raise ToolError(UNAVAILABLE)
    if not response.is_success:
        message = data.get("message")  # a list when several fields are wrong
        raise ToolError("; ".join(message) if isinstance(message, list) else str(message))
    rejections = [h["reason"] for h in data["history"] if h["action"] == "rejected"]
    return WorkOrder.model_validate(data | {
        "equipment": data["equipment"]["tag"],
        "rejection_reason": rejections[-1] if data["status"] == "rejected" else None,
    })


@mcp.tool()
async def create_draft(ctx: Context, equipment: Equipment, task: Task, priority: Priority,
                       rationale: Rationale, citations: Citations) -> WorkOrder:
    """Save a new draft work order. Every quote must be in the manual, or the draft is refused.
    Each call makes a new draft, so do not repeat a call that succeeded."""
    return await call(ctx, "POST", "/work-orders", {
        "equipment": equipment, "task": task, "priority": priority, "rationale": rationale,
        "citations": [c.model_dump() for c in citations]})


@mcp.tool()
async def revise_draft(ctx: Context, work_order_id: WorkOrderId, version: Annotated[int, Field(ge=1)],
                       equipment: Equipment | None = None, task: Task | None = None,
                       priority: Priority | None = None, rationale: Rationale | None = None,
                       citations: Citations | None = None) -> WorkOrder:
    """Change a draft or rejected work order. Give the version you read, and only the fields to change.
    New citations replace all the old ones, so revise the rationale with them."""
    changes = {"equipment": equipment, "task": task, "priority": priority, "rationale": rationale,
               "citations": citations and [c.model_dump() for c in citations]}
    return await call(ctx, "PATCH", f"/work-orders/{work_order_id}",
                      {"version": version} | {k: v for k, v in changes.items() if v is not None})


@mcp.tool()
async def get_work_order(ctx: Context, work_order_id: WorkOrderId) -> WorkOrder:
    """Read a work order: its status, its content, and the reason if it was rejected."""
    return await call(ctx, "GET", f"/work-orders/{work_order_id}")


@mcp.custom_route("/health", methods=["GET"])
async def health(request: Request) -> JSONResponse:
    """For container health checks: only says that this server runs. It keeps nothing and has no database."""
    return JSONResponse({"status": "ok"})


def allowed_hosts(extra: str) -> TransportSecuritySettings:
    """The names callers may use for this server, so a web page cannot reach it under a name of its own.
    MCP_ALLOWED_HOSTS adds names, separated by commas, for example mcp-server in a container."""
    names = ["127.0.0.1", "localhost", "[::1]", *(name.strip() for name in extra.split(",") if name.strip())]
    return TransportSecuritySettings(
        allowed_hosts=[f"{name}:*" for name in names],
        allowed_origins=["http://127.0.0.1:*", "http://localhost:*", "http://[::1]:*"])


# Stateless: every request brings its own token, so no session can be reused with another one.
app = mcp.streamable_http_app(stateless_http=True, json_response=True,
                              transport_security=allowed_hosts(os.getenv("MCP_ALLOWED_HOSTS", "")))

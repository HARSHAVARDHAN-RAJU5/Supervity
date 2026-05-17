"""
app/routers/ai.py
-----------------
POST /api/ai/chat
Calls the Supervity SSE streaming workflow, accumulates chunks,
and returns structured JSON { result, hubspot, exceptions } to the
Next.js frontend via apiClient.post('/api/ai/chat', ...).

GET /api/ai/workflows
Proxies the Supervity workflow runs list so the frontend can display
live insights without exposing the token to the browser.

POST /api/ai/manager
Calls the SalesAutoPilot query agent (guardrail LLM) and returns
a clean natural language answer to the AI Manager chat.
"""

import os
import json
import logging
import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, EmailStr

router = APIRouter(prefix="/ai", tags=["ai"])
log = logging.getLogger(__name__)

# ── Config ─────────────────────────────────────────────────────────────────

SUPERVITY_TOKEN = os.getenv("SUPERVITY_TOKEN", "") or "eyJhbGciOiJSUzI1NiIsInR5cCIgOiAiSldUIiwia2lkIiA6ICJCOVg3RVFFWE8td25ucjBJd3Zjbm5vQWlVcWdDM1JpNzh2aGMxMG9xTmJnIn0.eyJleHAiOjE3ODU3NjQ3NDgsImlhdCI6MTc3ODk1NzM1NywianRpIjoiMmU4N2QyNDEtM2VhYy00MmRjLWEyZmQtODUxYWQ1MTU1NjczIiwiaXNzIjoiaHR0cHM6Ly9hdXRvLXNzby5zdXBlcnZpdHkuYWkvYXV0aC9yZWFsbXMvdGVjaGZvcmNlIiwiYXVkIjoiYWNjb3VudCIsInN1YiI6ImIzMWI5Yzc0LTU1ZjAtNDQ2MC1iNjAzLTk0NTZmNzQ5NGQ0YiIsInR5cCI6IkJlYXJlciIsImF6cCI6ImJvdC1tYWtlciIsInNpZCI6IjU2NTNiMTE5LWIwOTMtNGEwYS1hZDY3LWY1MTU2MDQ4MDQ2ZSIsImFsbG93ZWQtb3JpZ2lucyI6WyJodHRwczovL2F1dG8uc3VwZXJ2aXR5LmFpIiwiKiJdLCJyZWFsbV9hY2Nlc3MiOnsicm9sZXMiOlsiZGVmYXVsdC1yb2xlcy10ZWNoZm9yY2UiLCJvZmZsaW5lX2FjY2VzcyIsInVtYV9hdXRob3JpemF0aW9uIl19LCJyZXNvdXJjZV9hY2Nlc3MiOnsiYWNjb3VudCI6eyJyb2xlcyI6WyJtYW5hZ2UtYWNjb3VudCIsIm1hbmFnZS1hY2NvdW50LWxpbmtzIiwidmlldy1wcm9maWxlIl19fSwic2NvcGUiOiJvcGVuaWQgcHJvZmlsZSBlbWFpbCIsImVtYWlsX3ZlcmlmaWVkIjpmYWxzZSwibmFtZSI6IkhhcnNoYXZhcmRoYW4gUmFqdSIsImdyb3VwcyI6WyIvVGVhbSBIL1JvbGVzL0FkbWlucyIsIi9UZWFtIEgvVGVhbSBIL1JvbGVzL0FkbWlucyIsIi9UZWFtIEgiXSwicHJlZmVycmVkX3VzZXJuYW1lIjoiaGFyc2hhaHY1cm1AZ21haWwuY29tIiwiZ2l2ZW5fbmFtZSI6IkhhcnNoYXZhcmRoYW4iLCJmYW1pbHlfbmFtZSI6IlJhanUiLCJlbWFpbCI6ImhhcnNoYWh2NXJtQGdtYWlsLmNvbSJ9.Pl-9atDYDv5AbZ_oPzUuKBoijWkrQhMJs1R6JtNHptehemgwRucMIumIYvrzVBu7_dUL0PqmaYMLXEC-qmBMJ-gXeLZL8hORyVjHueCgResqFsnDPEvorL8nJast017xaJFTeEZDeFcjIyM8zLzKa8-40gfzhzr3yM8iUbRTSdU2wA9vH1cdnoEv-wSuZwFmKMJaBtdMXdIUR5MvH8l8wv79If7WC10OdXI0QLMltRTYXdxun134wAjeXIm8Mxpkm8oAxrsYgTcpaj528F4tTO64BdNcZLwMeYmuj6uTJ_uKnPrcNqpovCEITgtAtIb8zE6l1UsTBJc4jxYvuPOuoA"
ORCHESTRATOR_ID  = os.getenv("ORCHESTRATOR_ID", "") or "019e30f5-171e-7000-b0b8-a2234e2a6ec2"
MANAGER_WORKFLOW = "019e309b-1b0d-7000-b387-1806ef60fcf7"
STREAM_URL       = "https://auto-workflow-api.supervity.ai/api/v1/workflow-runs/execute/stream"

# ── Schemas ────────────────────────────────────────────────────────────────

class ChatRequest(BaseModel):
    target_email: EmailStr
    extra: dict = {}

class HubSpotStats(BaseModel):
    total_contacts:  int   = 0
    open_deals:      int   = 0
    deals_value:     float = 0.0
    emails_sent:     int   = 0
    reply_rate:      float = 0.0
    meetings_booked: int   = 0

class WorkbenchException(BaseModel):
    id:              str | int  = ""
    type:            str        = "AGENT ERROR"
    severity:        str        = "yellow"
    source:          str        = "AutoPilot"
    clientId:        str | None = None
    description:     str        = ""
    timestamp:       str        = ""
    status:          str        = "open"
    primaryAction:   str        = "Review"
    secondaryAction: str        = "Skip"
    raw:             dict       = {}

class ChatResponse(BaseModel):
    result:     dict
    hubspot:    HubSpotStats
    exceptions: list[WorkbenchException]

# ── Helpers ────────────────────────────────────────────────────────────────

_SEVERITY_MAP = {
    "critical": "red",   "error":   "red",
    "high":     "orange","warning": "orange",
    "medium":   "yellow","low":     "yellow",
    "info":     "blue",  "pattern": "blue",
}

def _supervity_headers(content_type: str = "application/json") -> dict:
    return {
        "Authorization": f"Bearer {SUPERVITY_TOKEN}",
        "x-source": "v1",
        "x-active-org": "Team H",
        "Content-Type": content_type,
    }

def _parse_sse(raw_text: str) -> dict:
    """Merge all SSE data: {...} lines into one dict."""
    merged: dict = {}
    for line in raw_text.splitlines():
        line = line.strip()
        if not line.startswith("data:"):
            continue
        payload = line[len("data:"):].strip()
        if not payload or payload == "[DONE]":
            continue
        try:
            chunk = json.loads(payload)
            if isinstance(chunk, dict):
                merged.update(chunk)
        except json.JSONDecodeError:
            pass
    return merged

def _extract_manager_answer(payload: dict) -> str:
    """Extract the answer from the nested activityRuns structure."""
    # Try nested activityRuns path first
    workflow_run = payload.get("workflowRun", {})
    activity_runs = workflow_run.get("activityRuns", [])
    for run in activity_runs:
        if run.get("stepId") == "generate_ai_response":
            output_str = run.get("outputs", {}).get("output", "")
            try:
                parsed = json.loads(output_str)
                answer = parsed.get("answer")
                if answer:
                    return answer
            except Exception:
                pass

    # Fallback to top-level keys
    return (
        payload.get("answer")
        or payload.get("response")
        or payload.get("result")
        or payload.get("output")
        or "I'm sorry, I couldn't process that request."
    )

def _extract_hubspot(payload: dict) -> HubSpotStats:
    hs = payload.get("hubspot") or payload.get("hubspot_data") or {}
    return HubSpotStats(
        total_contacts  = hs.get("total_contacts",  0),
        open_deals      = hs.get("open_deals",      0),
        deals_value     = hs.get("deals_value",     0.0),
        emails_sent     = hs.get("emails_sent",     0),
        reply_rate      = hs.get("reply_rate",      0.0),
        meetings_booked = hs.get("meetings_booked", 0),
    )

def _extract_exceptions(payload: dict) -> list[WorkbenchException]:
    raw_list = (
        payload.get("exceptions")
        or payload.get("errors")
        or payload.get("workflow_exceptions")
        or []
    )
    out = []
    for i, exc in enumerate(raw_list):
        if not isinstance(exc, dict):
            exc = {"message": str(exc)}
        severity = _SEVERITY_MAP.get(str(exc.get("severity", "")).lower(), "yellow")
        out.append(WorkbenchException(
            id              = exc.get("id", f"exc-{i:03d}"),
            type            = exc.get("type", "AGENT ERROR").upper(),
            severity        = severity,
            source          = exc.get("source", exc.get("agent", "AutoPilot")),
            clientId        = exc.get("clientId") or exc.get("client_id"),
            description     = exc.get("message", exc.get("description", "")),
            timestamp       = exc.get("timestamp", exc.get("created_at", "")),
            status          = exc.get("status", "open"),
            primaryAction   = exc.get("primaryAction", exc.get("primary_action", "Review")),
            secondaryAction = exc.get("secondaryAction", exc.get("secondary_action", "Skip")),
            raw             = exc,
        ))
    return out

# ── Routes ─────────────────────────────────────────────────────────────────

@router.post("/chat", response_model=ChatResponse)
async def chat(req: ChatRequest):
    if not SUPERVITY_TOKEN:
        raise HTTPException(status_code=500, detail="SUPERVITY_TOKEN is not configured.")

    log.info(f"TOKEN (first 50 chars): {SUPERVITY_TOKEN[:50]}")
    log.info(f"ORCHESTRATOR_ID: {ORCHESTRATOR_ID}")

    headers = _supervity_headers("application/x-www-form-urlencoded")
    form_data = {
        "workflowId": ORCHESTRATOR_ID,
        "inputs[target_email]": req.target_email,
        **{f"inputs[{k}]": v for k, v in req.extra.items()},
    }

    try:
        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.post(STREAM_URL, headers=headers, data=form_data)
            resp.raise_for_status()
            raw_text = resp.text
    except httpx.HTTPStatusError as exc:
        raise HTTPException(
            status_code=exc.response.status_code,
            detail=f"Supervity API error: {exc.response.text}",
        )
    except httpx.RequestError as exc:
        raise HTTPException(status_code=502, detail=f"Network error: {exc}")

    payload = _parse_sse(raw_text)

    return ChatResponse(
        result     = payload,
        hubspot    = _extract_hubspot(payload),
        exceptions = _extract_exceptions(payload),
    )


@router.get("/workflows")
async def get_workflows():
    """Proxy Supervity workflow runs for AI Insights page."""
    if not SUPERVITY_TOKEN:
        raise HTTPException(status_code=500, detail="SUPERVITY_TOKEN is not configured.")
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.get(
                "https://auto-workflow-api.supervity.ai/api/v1/workflow-runs?limit=50",
                headers=_supervity_headers()
            )
            resp.raise_for_status()
            return resp.json()
    except httpx.HTTPStatusError as exc:
        raise HTTPException(
            status_code=exc.response.status_code,
            detail=f"Supervity error: {exc.response.text}"
        )
    except httpx.RequestError as exc:
        raise HTTPException(status_code=502, detail=f"Network error: {exc}")


@router.post("/manager")
async def manager_chat(req: dict):
    """AI Manager chat — calls SalesAutoPilot guardrail LLM agent."""
    query = req.get("message", "")
    if not query:
        raise HTTPException(status_code=400, detail="message is required")

    headers = {
        "Authorization": f"Bearer {SUPERVITY_TOKEN}",
        "x-source": "v1",
        "x-active-org": "Team H",
        "Content-Type": "application/x-www-form-urlencoded",
    }
    form_data = {
        "workflowId": MANAGER_WORKFLOW,
        "inputs[query]": query,
    }

    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(STREAM_URL, headers=headers, data=form_data)
            resp.raise_for_status()
            payload = _parse_sse(resp.text)
            answer = _extract_manager_answer(payload)
            return {"response": answer}
    except httpx.HTTPStatusError as exc:
        raise HTTPException(
            status_code=exc.response.status_code,
            detail=f"Supervity error: {exc.response.text}"
        )
    except httpx.RequestError as exc:
        raise HTTPException(status_code=502, detail=f"Network error: {exc}")
"""Public local routes; jobs expose projections, never their private payload."""

from hashlib import sha256
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Header, Query, Request, Response
from fastapi import Path as ApiPath
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict

from .schemas import BatchRequest, ConnectRequest, DownloadRequest, InspectionRequest
from .streaming import file_response

ID = Annotated[str, ApiPath(pattern=r"^[a-f0-9]{32}$")]
Key = Annotated[str | None, Header(alias="Idempotency-Key")]
STATIC = Path(__file__).parent / "static"


class EmptyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")


class OnboardingOutcome(EmptyRequest):
    status: Literal["completed", "skipped"]


def install_routes(app):
    app.mount("/static", StaticFiles(directory=STATIC, follow_symlink=False), name="static")

    @app.get("/")
    def home():
        page = (STATIC / "index.html").read_text(encoding="utf-8")
        script_version = sha256((STATIC / "app.js").read_bytes()).hexdigest()[:16]
        library_version = sha256((STATIC / "library.js").read_bytes()).hexdigest()[:16]
        style_version = sha256((STATIC / "app.css").read_bytes()).hexdigest()[:16]
        page = page.replace(
            'src="/static/library.js"', f'src="/static/library.js?v={library_version}"'
        ).replace('href="/static/app.css"', f'href="/static/app.css?v={style_version}"')
        for asset in ("onboarding.js", "onboarding.css"):
            version = sha256((STATIC / asset).read_bytes()).hexdigest()[:16]
            page = page.replace(f'="/static/{asset}"', f'="/static/{asset}?v={version}"')
        return HTMLResponse(
            page.replace('src="/static/app.js"', f'src="/static/app.js?v={script_version}"'),
            headers={
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "Content-Security-Policy": (
                    "default-src 'self'; script-src 'self'; style-src 'self'; "
                    "img-src 'self' data:; connect-src 'self'; object-src 'none'; "
                    "base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
                ),
            },
        )

    @app.get("/api/onboarding")
    def onboarding(request: Request):
        return request.app.state.service.repository.onboarding()

    @app.post("/api/onboarding/start")
    def start_onboarding(request: Request):
        return request.app.state.service.repository.onboarding(claim=True)

    @app.put("/api/onboarding")
    def finish_onboarding(body: OnboardingOutcome, request: Request):
        return request.app.state.service.repository.onboarding(outcome=body.status)

    @app.get("/api/browser-session")
    def browser_session(request: Request):
        return request.app.state.sessions.status()

    @app.post("/api/browser-session/connect")
    def connect_browser(body: ConnectRequest, request: Request):
        return request.app.state.sessions.connect(body.profile_id, body.url, body.consent)

    @app.post("/api/browser-session/probe")
    def probe_browser(request: Request, body: EmptyRequest | None = None):
        return request.app.state.sessions.focus()

    @app.post("/api/browser-session/retry")
    def retry_browser(request: Request, body: EmptyRequest | None = None):
        return request.app.state.sessions.retry()

    @app.delete("/api/browser-session")
    def disconnect_browser(request: Request, body: EmptyRequest | None = None):
        return request.app.state.sessions.disconnect()

    @app.post("/api/inspections", status_code=202)
    def inspect(body: InspectionRequest, request: Request, idempotency_key: Key = None):
        job_id = request.app.state.service.inspect(body.url, idempotency_key)
        return {"id": job_id}

    @app.get("/api/inspections/{job_id}")
    def inspection(job_id: ID, request: Request):
        return request.app.state.service.snapshot(job_id, inspection_only=True)

    @app.post("/api/inspections/{job_id}/refresh", status_code=202)
    def refresh(
        job_id: ID, request: Request, body: EmptyRequest | None = None, idempotency_key: Key = None
    ):
        service = request.app.state.service
        job = service.repository.get(job_id)
        if job["kind"] != "inspect":
            raise KeyError(job_id)
        return {"id": service.inspect(job["payload"]["url"], idempotency_key)}

    @app.post("/api/jobs", status_code=202)
    def download(body: DownloadRequest, request: Request, idempotency_key: Key = None):
        return {"id": request.app.state.service.download(body, idempotency_key)}

    @app.get("/api/jobs")
    def jobs(request: Request):
        service = request.app.state.service
        ids = list(dict.fromkeys(service.repository.active_ids() + service.repository.recent()))
        return {
            "jobs": [service.snapshot(job_id) for job_id in ids],
            "batches": [
                service.batch_summary(ident) for ident in service.repository.recent_batches()
            ],
        }

    @app.get("/api/library")
    def library(
        request: Request,
        view: Literal["downloads", "history"] = "downloads",
        offset: int = Query(0, ge=0, le=1000000),
        limit: int = Query(10, ge=1, le=10),
        q: str = Query("", max_length=200),
        status: Literal[
            "",
            "active",
            "attention",
            "queued",
            "running",
            "paused",
            "completed",
            "failed",
            "cancelled",
            "interrupted",
            "partial",
        ] = "",
        snapshot: float | None = Query(None, ge=0, allow_inf_nan=False),
        job_id: str | None = Query(None, pattern=r"^[a-f0-9]{32}$"),
    ):
        service = request.app.state.service
        groups, total, offset, snapshot = service.repository.library_page(
            view, offset, limit, q.strip(), status, snapshot, job_id
        )
        items = []
        for group in groups:
            jobs = [service.snapshot(ident) for ident in group["ids"]]
            if group["batch_id"]:
                summary = service.batch_summary(group["batch_id"])
                if view == "history":
                    counts = {
                        state: sum(job["state"] == state for job in jobs)
                        for state in ("completed", "failed", "partial", "cancelled", "interrupted")
                    }
                    summary.update(
                        counts=counts,
                        state="completed" if counts["completed"] == len(jobs) else "partial",
                    )
                items.append({**summary, "kind": "batch", "jobs": jobs})
            else:
                items.append({"kind": "download", "id": jobs[0]["id"], "job": jobs[0]})
        return {
            "items": items,
            "total": total,
            "offset": offset,
            "limit": limit,
            "next_offset": offset + limit if offset + limit < total else None,
            "snapshot": snapshot,
            "pending_total": service.repository.library_page("downloads", limit=1)[1],
        }

    @app.get("/api/jobs/{job_id}/attempts")
    def attempts(job_id: ID, request: Request):
        service = request.app.state.service
        ids = service.repository.attempt_ids(job_id)
        return {"jobs": [service.snapshot(ident) for ident in ids]}

    @app.post("/api/batches", status_code=202)
    def batch_create(body: BatchRequest, request: Request, idempotency_key: Key = None):
        return {"id": request.app.state.service.batch_create(body, idempotency_key)}

    @app.get("/api/batches")
    def batches(request: Request):
        service = request.app.state.service
        return {
            "batches": [
                service.batch_snapshot(ident) for ident in service.repository.recent_batches()
            ]
        }

    @app.get("/api/batches/{batch_id}")
    def batch(batch_id: ID, request: Request):
        return request.app.state.service.batch_snapshot(batch_id)

    @app.post("/api/batches/{batch_id}/cancel")
    def cancel_batch(batch_id: ID, request: Request, body: EmptyRequest | None = None):
        request.app.state.repository.cancel_batch(batch_id)
        return request.app.state.service.batch_snapshot(batch_id)

    @app.post("/api/jobs/{job_id}/continue-without-subtitles")
    def continue_video(job_id: ID, request: Request, body: EmptyRequest | None = None):
        return request.app.state.service.continue_without_subtitles(job_id)

    @app.get("/api/history")
    def history(
        request: Request,
        offset: int = Query(0, ge=0, le=1000000),
        limit: int = Query(20, ge=1, le=50),
    ):
        service = request.app.state.service
        ids, total = service.repository.page(offset, limit)
        return {
            "jobs": [service.snapshot(ident) for ident in ids],
            "total": total,
            "offset": offset,
            "limit": limit,
            "next_offset": offset + limit if offset + limit < total else None,
        }

    @app.post("/api/jobs/{job_id}/cancel")
    def cancel(job_id: ID, request: Request, body: EmptyRequest | None = None):
        request.app.state.repository.cancel(job_id)
        return request.app.state.service.snapshot(job_id)

    @app.post("/api/jobs/{job_id}/pause")
    def pause(job_id: ID, request: Request, body: EmptyRequest | None = None):
        request.app.state.service.pause(job_id)
        return request.app.state.service.snapshot(job_id)

    @app.post("/api/jobs/{job_id}/resume")
    def resume(job_id: ID, request: Request, body: EmptyRequest | None = None):
        request.app.state.service.resume(job_id)
        return request.app.state.service.snapshot(job_id)

    @app.post("/api/jobs/{job_id}/retry", status_code=202)
    def retry(
        job_id: ID, request: Request, body: EmptyRequest | None = None, idempotency_key: Key = None
    ):
        return {"id": request.app.state.service.retry(job_id, idempotency_key)}

    @app.delete("/api/jobs/{job_id}/files", status_code=204)
    def delete_results(job_id: ID, request: Request, body: EmptyRequest | None = None):
        request.app.state.artifacts.delete_results(job_id)
        return Response(status_code=204)

    @app.get("/api/jobs/{job_id}")
    def job(job_id: ID, request: Request):
        return request.app.state.service.snapshot(job_id)

    @app.get("/api/folders")
    def folders(request: Request):
        return {"folders": request.app.state.service.destinations.listing()}

    @app.post("/api/jobs/{job_id}/open-folder")
    def open_folder(job_id: ID, request: Request, body: EmptyRequest | None = None):
        request.app.state.artifacts.open_folder(job_id)
        return {"opened": True}

    @app.post("/api/artifacts/{artifact_id}/open")
    def open_file(artifact_id: ID, request: Request, body: EmptyRequest | None = None):
        request.app.state.artifacts.open(artifact_id)
        return {"opened": True}

    @app.get("/api/artifacts/{artifact_id}/file")
    def stream_file(artifact_id: ID, request: Request):
        return file_response(request.app.state.artifacts, artifact_id, request.headers.get("range"))

    @app.delete("/api/artifacts/{artifact_id}", status_code=204)
    def delete_file(artifact_id: ID, request: Request, body: EmptyRequest | None = None):
        request.app.state.artifacts.delete(artifact_id)
        return Response(status_code=204)

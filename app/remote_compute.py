"""Password-protected remote compute service for Agent Shadi.

The public tunnel exposes only a small extraction API. It never forwards the
main Agent Shadi application, local database, browser sessions, or filesystem.
Job payloads and results live in memory on the host and are not persisted.
"""
from __future__ import annotations

import atexit
import base64
import hashlib
import hmac
import json
import os
import queue
import re
import secrets
import shutil
import socket
import subprocess
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlparse

import httpx
import uvicorn
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field


class RemoteComputeError(RuntimeError):
    """A safe, user-presentable remote compute error."""


class HostStartBody(BaseModel):
    password: str = Field(min_length=16, max_length=256)
    max_concurrent_jobs: int = Field(default=1, ge=1, le=2)
    tunnel_provider: str = Field(default="ngrok", max_length=40)
    ngrok_authtoken: str | None = Field(default=None, max_length=500)


class ClientConnectBody(BaseModel):
    address: str = Field(min_length=8, max_length=500)
    password: str = Field(min_length=16, max_length=256)


class WorkerLoginBody(BaseModel):
    password: str = Field(min_length=1, max_length=256)


class WorkerJobBody(BaseModel):
    raw_text: str = Field(min_length=1, max_length=100_000)
    posted_at: str | None = Field(default=None, max_length=120)
    workflow_config: dict[str, Any]


class RemoteComputeManager:
    # ngrok's free-plan interstitial is intended for browser visitors. The
    # programmatic Agent Shadi client sends this header on every API request.
    NGROK_BYPASS_HEADERS = {"ngrok-skip-browser-warning": "1"}
    TOKEN_TTL_SECONDS = 365 * 24 * 60 * 60
    MAX_QUEUED_JOBS = 20
    MAX_CONFIG_BYTES = 160_000
    JOB_RETENTION_SECONDS = 30 * 60
    STOP_RESULT_DRAIN_SECONDS = 12
    MAX_JOB_EVENT_HISTORY = 512
    JOB_STREAM_HEARTBEAT_SECONDS = 15
    CLIENT_HEALTH_CACHE_SECONDS = 600
    CLIENT_HEALTH_FAILURE_INITIAL_SECONDS = 30
    CLIENT_HEALTH_FAILURE_MAX_SECONDS = 900
    REMOTE_STREAM_RETRY_INITIAL_SECONDS = 1.0
    REMOTE_STREAM_RETRY_MAX_SECONDS = 30.0

    def __init__(self, data_dir: Path):
        self.data_dir = Path(data_dir).resolve()
        self.data_dir.mkdir(parents=True, exist_ok=True)
        try:
            self.data_dir.chmod(0o700)
        except OSError:
            pass
        self.host_file = self.data_dir / "remote_compute_host.json"
        self.client_file = self.data_dir / "remote_compute_client.json"
        self._lock = threading.RLock()
        self._job_condition = threading.Condition(self._lock)
        self._login_lock = threading.Lock()
        self._login_failures: dict[str, list[float]] = {}
        self._host_config = self._read_json(self.host_file)
        self._client_config = self._read_json(self.client_file)
        # Cache entries store an absolute monotonic expiry, not a check timestamp.
        self._client_health_cache: tuple[str, str, float, dict[str, Any]] | None = None
        self._client_health_failure_count = 0
        self._host_enabled = False
        self._accepting = False
        self._stopping = False
        self._public_address: str | None = None
        self._active_tunnel_provider: str | None = None
        self._last_tunnel_error = ""
        self._worker_app: FastAPI | None = None
        self._worker_server: uvicorn.Server | None = None
        self._worker_socket: socket.socket | None = None
        self._worker_thread: threading.Thread | None = None
        self._worker_port: int | None = None
        self._tunnel_process: subprocess.Popen[str] | None = None
        self._tunnel_reader: threading.Thread | None = None
        self._tunnel_lines: queue.Queue[str] = queue.Queue()
        self._executor: ThreadPoolExecutor | None = None
        self._extractor: Callable[..., dict[str, Any]] | None = None
        self._model_check: Callable[[], dict[str, Any]] | None = None
        self._jobs: dict[str, dict[str, Any]] = {}
        self._active_futures: set[Any] = set()
        self._worker_http_requests_total = 0
        self._worker_request_body_bytes_total = 0
        self._worker_response_payload_bytes_total = 0
        self._max_concurrent_jobs = 1
        self._starting = False
        self._stop_finalizing = False
        self._shutdown_complete = False
        atexit.register(self.shutdown)

    @staticmethod
    def _read_json(path: Path) -> dict[str, Any]:
        try:
            value = json.loads(path.read_text(encoding="utf-8"))
            return value if isinstance(value, dict) else {}
        except (OSError, ValueError, TypeError):
            return {}

    @staticmethod
    def _write_private_json(path: Path, value: dict[str, Any]) -> None:
        temp = path.with_suffix(path.suffix + ".tmp")
        temp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
        try:
            temp.chmod(0o600)
        except OSError:
            pass
        os.replace(temp, path)
        try:
            path.chmod(0o600)
        except OSError:
            pass

    @staticmethod
    def _password_digest(password: str, salt: bytes) -> bytes:
        return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 310_000, dklen=32)

    def _ensure_host_credentials(self, password: str) -> None:
        with self._lock:
            if not self._host_config.get("password_hash"):
                salt = secrets.token_bytes(16)
                self._host_config = {
                    **self._host_config,
                    "salt": base64.urlsafe_b64encode(salt).decode("ascii"),
                    "password_hash": base64.urlsafe_b64encode(self._password_digest(password, salt)).decode("ascii"),
                    "token_secret": secrets.token_urlsafe(48),
                    "password_changed_at": int(time.time()),
                }
                self._write_private_json(self.host_file, self._host_config)
                return
            if not self._verify_password(password):
                raise RemoteComputeError("The server password is incorrect.")
            # Older or damaged host configuration files may contain a password
            # hash but no usable token-signing secret. Never sign bearer tokens
            # with an empty/weak key: repair the secret after password proof,
            # persisting it before issuing any new client session.
            token_secret = self._host_config.get("token_secret")
            if not isinstance(token_secret, str) or len(token_secret) < 32:
                self._host_config["token_secret"] = secrets.token_urlsafe(48)
                self._host_config["token_secret_rotated_at"] = int(time.time())
                self._write_private_json(self.host_file, self._host_config)

    def _verify_password(self, password: str) -> bool:
        try:
            salt = base64.urlsafe_b64decode(self._host_config["salt"])
            expected = base64.urlsafe_b64decode(self._host_config["password_hash"])
            actual = self._password_digest(password, salt)
            return hmac.compare_digest(actual, expected)
        except (KeyError, ValueError, TypeError):
            return False

    def configure_ngrok_token(self, token: str) -> None:
        """Store the ngrok agent token only in this computer's private data folder."""
        token = str(token or "").strip()
        if len(token) < 20 or len(token) > 500 or not re.fullmatch(r"[A-Za-z0-9_.-]+", token):
            raise RemoteComputeError("Enter a valid ngrok authtoken from your ngrok dashboard.")
        with self._lock:
            self._host_config["ngrok_authtoken"] = token
            self._write_private_json(self.host_file, self._host_config)

    @staticmethod
    def _remote_headers(token: str | None = None) -> dict[str, str]:
        headers = {
            **RemoteComputeManager.NGROK_BYPASS_HEADERS,
            "User-Agent": "AgentShadiRemoteCompute/1.1",
        }
        if token:
            headers["Authorization"] = f"Bearer {token}"
        return headers

    def change_password(self, current_password: str, new_password: str) -> None:
        if len(new_password) < 16:
            raise RemoteComputeError("Use a password or passphrase with at least 16 characters.")
        with self._lock:
            if not self._host_config.get("password_hash") or not self._verify_password(current_password):
                raise RemoteComputeError("The current server password is incorrect.")
            salt = secrets.token_bytes(16)
            self._host_config.update({
                "salt": base64.urlsafe_b64encode(salt).decode("ascii"),
                "password_hash": base64.urlsafe_b64encode(self._password_digest(new_password, salt)).decode("ascii"),
                # Rotating the signing secret revokes every previously issued client token.
                "token_secret": secrets.token_urlsafe(48),
                "password_changed_at": int(time.time()),
            })
            self._write_private_json(self.host_file, self._host_config)

    def _issue_token(self) -> str:
        payload = {"scope": "extract", "exp": int(time.time()) + self.TOKEN_TTL_SECONDS, "jti": secrets.token_urlsafe(12)}
        encoded = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode()).decode().rstrip("=")
        secret_value = self._host_config.get("token_secret")
        if not isinstance(secret_value, str) or len(secret_value) < 32:
            raise RemoteComputeError("The host token-signing secret is missing or invalid. Re-enter the server password to repair host credentials.")
        secret = secret_value.encode("utf-8")
        signature = hmac.new(secret, encoded.encode(), hashlib.sha256).hexdigest()
        return f"{encoded}.{signature}"

    def _token_valid(self, token: str) -> bool:
        try:
            encoded, signature = token.split(".", 1)
            secret_value = self._host_config.get("token_secret")
            if not isinstance(secret_value, str) or len(secret_value) < 32:
                return False
            secret = secret_value.encode("utf-8")
            expected = hmac.new(secret, encoded.encode(), hashlib.sha256).hexdigest()
            if not hmac.compare_digest(expected, signature):
                return False
            payload = json.loads(base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)))
            return payload.get("scope") == "extract" and int(payload.get("exp", 0)) > int(time.time())
        except (ValueError, TypeError, KeyError, json.JSONDecodeError):
            return False

    @staticmethod
    def _normalise_address(address: str) -> str:
        address = address.strip().rstrip("/")
        parsed = urlparse(address)
        if parsed.scheme not in {"https", "http"} or not parsed.hostname:
            raise RemoteComputeError("Enter a complete server address beginning with https://.")
        is_loopback = parsed.hostname in {"localhost", "127.0.0.1", "::1"}
        if parsed.scheme != "https" and not is_loopback:
            raise RemoteComputeError("Remote connections must use HTTPS. Plain HTTP is allowed only for localhost testing.")
        if parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in {"", "/"}:
            raise RemoteComputeError("Enter only the server's base address. Do not include a path, username, query or fragment.")
        return address

    def _client_info(self) -> dict[str, Any]:
        config = self._client_config
        return {
            "connected": bool(config.get("base_url") and config.get("token")),
            "address": str(config.get("base_url") or ""),
            "connected_at": config.get("connected_at"),
            "label": str(config.get("label") or "Remote Agent Shadi server"),
        }

    def client_connected(self) -> bool:
        return bool(self._client_config.get("base_url") and self._client_config.get("token"))

    def client_health(self, force: bool = False) -> dict[str, Any]:
        with self._lock:
            info = self._client_info()
            token = str(self._client_config.get("token") or "")
            if not info["connected"]:
                self._client_health_cache = None
                self._client_health_failure_count = 0
                return {"connected": False, "online": False, "message": "No remote compute server is connected."}
            token_key = hashlib.sha256(token.encode("utf-8")).hexdigest()
            cached = self._client_health_cache
            now = time.monotonic()
            if (not force and cached and cached[0] == info["address"] and cached[1] == token_key
                    and now < cached[2]):
                return dict(cached[3])

        try:
            response = httpx.get(
                f"{info['address']}/session",
                headers=self._remote_headers(token),
                timeout=8, follow_redirects=False,
            )
            if response.status_code == 401:
                result = {"connected": True, "online": False, "auth_expired": True,
                          "message": "This saved access session is no longer valid. Re-enter the server password to reconnect.",
                          "address": info["address"]}
            else:
                response.raise_for_status()
                body = response.json()
                accepting = bool(body.get("ok") and body.get("accepting"))
                result = {"connected": True, "online": accepting, "accepting": accepting,
                          "message": "Remote server is ready for extraction." if accepting else "Remote server is online but not accepting new jobs.",
                          "address": info["address"]}
        except Exception as exc:
            result = {"connected": True, "online": False,
                      "message": f"Remote server is unreachable: {str(exc)[:240]}", "address": info["address"]}

        # A healthy display status is sampled at most every ten minutes. Failures
        # use bounded exponential backoff so an offline/expired endpoint cannot
        # generate a request every 30-second UI refresh. The actual job stream is
        # authoritative and still detects a stale connection when extraction starts.
        if result.get("online"):
            cache_seconds = self.CLIENT_HEALTH_CACHE_SECONDS
            failure_count = 0
        else:
            with self._lock:
                same_connection = (
                    self._client_info().get("address") == info["address"]
                    and str(self._client_config.get("token") or "") == token
                )
                failure_count = min(self._client_health_failure_count + 1, 6) if same_connection else 1
                cache_seconds = min(
                    self.CLIENT_HEALTH_FAILURE_INITIAL_SECONDS * (2 ** (failure_count - 1)),
                    self.CLIENT_HEALTH_FAILURE_MAX_SECONDS,
                )

        with self._lock:
            current = self._client_info()
            current_token = str(self._client_config.get("token") or "")
            if current.get("address") == info["address"] and current_token == token:
                self._client_health_failure_count = failure_count
                self._client_health_cache = (
                    info["address"], token_key, time.monotonic() + cache_seconds, dict(result),
                )
        return result

    def status(self) -> dict[str, Any]:
        with self._lock:
            now = time.time()
            for job_id, job in list(self._jobs.items()):
                if job.get("finished_at") and now - float(job["finished_at"]) > self.JOB_RETENTION_SECONDS:
                    self._jobs.pop(job_id, None)
            active = sum(1 for job in self._jobs.values() if job.get("status") in {"running", "queued"})
            return {
                "host": {
                    "configured": bool(self._host_config.get("password_hash")),
                    "enabled": self._host_enabled,
                    "starting": self._starting,
                    "accepting": self._accepting,
                    "stopping": self._stopping,
                    "public_address": self._public_address,
                    "tunnel_provider": self._active_tunnel_provider or str(self._host_config.get("tunnel_provider") or "ngrok"),
                    "ngrok_available": bool(shutil.which("ngrok")),
                    "ngrok_configured": bool(self._host_config.get("ngrok_authtoken")),
                    "cloudflared_available": bool(shutil.which("cloudflared")),
                    "active_jobs": active,
                    "max_concurrent_jobs": self._max_concurrent_jobs,
                    "last_error": self._last_tunnel_error,
                },
                "client": self._client_info(),
                "traffic": {
                    "worker_api_requests_since_start": self._worker_http_requests_total,
                    "worker_request_body_bytes_since_start": self._worker_request_body_bytes_total,
                    "worker_response_payload_bytes_since_start": self._worker_response_payload_bytes_total,
                    "worker_application_payload_bytes_since_start": (
                        self._worker_request_body_bytes_total + self._worker_response_payload_bytes_total
                    ),
                    "worker_response_payload_mb_since_start": round(self._worker_response_payload_bytes_total / (1024 * 1024), 3),
                    "measurement_note": "Application request Content-Length and response body bytes; excludes HTTP/TLS framing and is not provider billing data.",
                },
                "privacy": {
                    "main_app_exposed": False,
                    "job_data_persisted_on_host": False,
                    "password_stored_as_hash": True,
                },
            }

    def _schedule_job_expiry(self, job_id: str) -> None:
        """Erase completed message/result payloads after the short memory TTL."""
        timer = threading.Timer(self.JOB_RETENTION_SECONDS, self._expire_job, args=(job_id,))
        timer.name = "shadi-compute-job-expiry"
        timer.daemon = True
        timer.start()

    def _expire_job(self, job_id: str) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if job and job.get("finished_at") and time.time() - float(job["finished_at"]) >= self.JOB_RETENTION_SECONDS:
                self._jobs.pop(job_id, None)

    def _cleanup_jobs_locked(self) -> None:
        now = time.time()
        for job_id, job in list(self._jobs.items()):
            finished = job.get("finished_at")
            if finished and now - float(finished) > self.JOB_RETENTION_SECONDS:
                self._jobs.pop(job_id, None)

    def _append_job_event_locked(self, job: dict[str, Any], event_type: str, data: dict[str, Any]) -> None:
        """Append a bounded, replayable event while the manager lock is held."""
        sequence = int(job.get("next_event_id") or 1)
        event = {"id": sequence, "type": str(event_type), "data": dict(data)}
        history = list(job.get("event_history") or [])
        history.append(event)
        job["event_history"] = history[-self.MAX_JOB_EVENT_HISTORY:]
        job["next_event_id"] = sequence + 1
        self._job_condition.notify_all()

    @staticmethod
    def _job_event_snapshot(job_id: str, job: dict[str, Any]) -> dict[str, Any]:
        snapshot = {
            "job_id": job_id,
            "status": job.get("status", "running"),
            "phase": job.get("phase", "processing"),
            "percent": job.get("percent", 0),
            "message": job.get("message", "Processing on the remote GPU."),
            "output_preview": job.get("output_preview", ""),
            "error": job.get("error"),
        }
        if snapshot["status"] == "completed":
            snapshot["result"] = job.get("result")
        return snapshot

    def _iter_job_events(self, job_id: str, after_event_id: int = 0):
        """Yield authenticated job events as SSE frames; idle streams send heartbeats."""
        last_id = max(0, int(after_event_id or 0))
        while True:
            heartbeat = False
            with self._job_condition:
                self._cleanup_jobs_locked()
                job = self._jobs.get(job_id)
                if job is None:
                    missing = True
                    pending = []
                else:
                    missing = False
                    history = list(job.get("event_history") or [])
                    pending = [event for event in history if int(event.get("id") or 0) > last_id]
                    earliest = int(history[0]["id"]) if history else int(job.get("next_event_id") or 1)
                    if history and last_id < earliest - 1:
                        # The reconnect cursor fell behind the bounded journal. Send
                        # a state snapshot, then continue with the retained events.
                        pending.insert(0, {
                            "id": earliest - 1,
                            "type": "snapshot",
                            "data": self._job_event_snapshot(job_id, job),
                        })
                    terminal = str(job.get("status")) in {"completed", "failed", "cancelled"}
                    latest_id = int(job.get("next_event_id") or 1) - 1
                    if not pending and not terminal:
                        notified = self._job_condition.wait(timeout=self.JOB_STREAM_HEARTBEAT_SECONDS)
                        heartbeat = not notified
                    elif not pending and terminal and last_id >= latest_id:
                        return

            if missing:
                payload = {"job_id": job_id, "status": "failed", "error": "Remote extraction job not found or expired."}
                yield "event: error\ndata: " + json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n\n"
                return

            if heartbeat:
                yield ": keepalive\n\n"
                continue

            if not pending:
                # A notification may be unrelated to this job; re-check the journal.
                continue

            for event in pending:
                event_id = int(event.get("id") or 0)
                event_type = str(event.get("type") or "progress")
                payload = json.dumps(event.get("data") or {}, ensure_ascii=False, separators=(",", ":"))
                yield f"id: {event_id}\nevent: {event_type}\ndata: {payload}\n\n"
                last_id = max(last_id, event_id)
                if event_type in {"completed", "failed", "cancelled", "error"}:
                    return

    def _build_worker_app(self) -> FastAPI:
        worker = FastAPI(title="Agent Shadi Remote Compute", docs_url=None, redoc_url=None, openapi_url=None)
        manager = self

        @worker.middleware("http")
        async def measure_worker_traffic(request: Request, call_next):
            """Count requests and application body bytes (not provider wire billing)."""
            try:
                request_body_bytes = max(0, int(request.headers.get("content-length") or 0))
            except (TypeError, ValueError):
                request_body_bytes = 0
            with manager._lock:
                manager._worker_http_requests_total += 1
                manager._worker_request_body_bytes_total += request_body_bytes
            response = await call_next(request)
            body_iterator = getattr(response, "body_iterator", None)
            if body_iterator is not None:
                async def counted_body():
                    async for chunk in body_iterator:
                        if isinstance(chunk, bytes):
                            size = len(chunk)
                        elif isinstance(chunk, str):
                            size = len(chunk.encode("utf-8"))
                        else:
                            size = len(bytes(chunk))
                        with manager._lock:
                            manager._worker_response_payload_bytes_total += size
                        yield chunk
                response.body_iterator = counted_body()
            else:
                body = getattr(response, "body", b"")
                if body:
                    with manager._lock:
                        manager._worker_response_payload_bytes_total += len(body)
            return response

        @worker.get("/health")
        def health():
            with manager._lock:
                if not manager._host_enabled:
                    return {"ok": False, "service": "agent-shadi-compute", "accepting": False}
                return {"ok": True, "service": "agent-shadi-compute", "accepting": bool(manager._accepting), "protocol": 1}

        @worker.get("/session")
        def session_status(authorization: str | None = Header(default=None)):
            manager._require_token(authorization)
            with manager._lock:
                return {"ok": bool(manager._host_enabled), "accepting": bool(manager._host_enabled and manager._accepting),
                        "stopping": bool(manager._stopping), "protocol": 1}

        @worker.post("/auth/login")
        def login(payload: WorkerLoginBody, request: Request):
            # This worker is reached through a local tunnel agent. Do not trust
            # caller-supplied forwarding headers for brute-force throttling: a
            # remote client could spoof CF-Connecting-IP and rotate identities.
            # The tunnel reaches this loopback worker from one local peer, so the
            # limit is intentionally shared across requests to this host.
            host = request.client.host if request.client else "unknown"
            now = time.time()
            with manager._login_lock:
                recent = [t for t in manager._login_failures.get(host, []) if now - t < 300]
                if len(recent) >= 8:
                    raise HTTPException(429, "Too many unsuccessful login attempts. Try again in five minutes.")
                if not manager._verify_password(payload.password):
                    recent.append(now)
                    manager._login_failures[host] = recent
                    raise HTTPException(401, "The server password is incorrect.")
                manager._login_failures.pop(host, None)
            with manager._lock:
                if not manager._host_enabled or not manager._accepting:
                    raise HTTPException(503, "This Agent Shadi server is not accepting new work.")
                return {"ok": True, "access_token": manager._issue_token(), "token_type": "bearer", "expires_in": manager.TOKEN_TTL_SECONDS}

        def create_job(payload: WorkerJobBody, request_id: str | None = None) -> str:
            with manager._lock:
                manager._cleanup_jobs_locked()
                request_id = str(request_id or "").strip()
                if request_id and not re.fullmatch(r"[A-Za-z0-9._:-]{1,100}", request_id):
                    raise HTTPException(400, "The extraction request identifier is invalid.")
                if not manager._host_enabled:
                    raise HTTPException(503, "This server is not accepting new extraction jobs.")
                allowed_config = {"profile", "fields", "prompt", "examples", "preprocessing", "split_mode", "delimiter",
                                  "rules", "extraction_mode", "include_source_date", "auto_deduplicate_exact"}
                safe_config = {key: value for key, value in payload.workflow_config.items() if key in allowed_config}
                try:
                    cfg_size = len(json.dumps(safe_config, ensure_ascii=False).encode("utf-8"))
                except (TypeError, ValueError):
                    raise HTTPException(400, "Workflow configuration must be valid JSON.")
                if cfg_size > manager.MAX_CONFIG_BYTES:
                    raise HTTPException(413, "The extraction configuration is too large.")
                if not isinstance(safe_config.get("fields"), list) or not safe_config.get("fields"):
                    raise HTTPException(400, "The request must include the workflow's extraction fields.")
                job_payload = payload.model_dump()
                job_payload["workflow_config"] = safe_config
                fingerprint_source = json.dumps(
                    {"raw_text": payload.raw_text, "posted_at": payload.posted_at, "workflow_config": safe_config},
                    ensure_ascii=False, sort_keys=True, separators=(",", ":"),
                ).encode("utf-8")
                request_fingerprint = hashlib.sha256(fingerprint_source).hexdigest()
                if request_id:
                    existing = next((job for job in manager._jobs.values() if job.get("client_request_id") == request_id), None)
                    if existing:
                        if not hmac.compare_digest(str(existing.get("request_fingerprint") or ""), request_fingerprint):
                            raise HTTPException(409, "This extraction request identifier was already used for a different payload.")
                        # An accepted job must remain resumable even if the host
                        # has stopped accepting new jobs or its queue is now full.
                        return str(existing["id"])
                if not manager._accepting:
                    raise HTTPException(503, "This server is not accepting new extraction jobs.")
                pending = sum(1 for job in manager._jobs.values() if job.get("status") in {"queued", "running"})
                if pending >= manager.MAX_QUEUED_JOBS:
                    raise HTTPException(429, "This server's extraction queue is full. Try again later.")
                if manager._extractor is None:
                    raise HTTPException(503, "The host extraction engine is not available.")
                job_id = uuid.uuid4().hex
                job = {
                    "id": job_id, "status": "queued", "phase": "queued", "percent": 0,
                    "message": "Waiting for an available GPU worker.", "created_at": time.time(),
                    "finished_at": None, "result": None, "error": None, "cancel_requested": False,
                    "events": [], "output_preview": "", "pending_output_delta": "",
                    "last_stream_emit": 0.0, "event_history": [], "next_event_id": 1,
                    "client_request_id": request_id or None, "request_fingerprint": request_fingerprint,
                }
                manager._jobs[job_id] = job
                manager._append_job_event_locked(job, "progress", {
                    "job_id": job_id, "status": "queued", "phase": "queued", "percent": 0,
                    "message": job["message"],
                })
                if manager._executor is None:
                    manager._executor = ThreadPoolExecutor(max_workers=manager._max_concurrent_jobs, thread_name_prefix="shadi-remote-compute")
                future = manager._executor.submit(manager._execute_job, job_id, job_payload)
                manager._active_futures.add(future)
                future.add_done_callback(manager._future_finished)
                return job_id

        @worker.post("/jobs")
        def submit_job(payload: WorkerJobBody, authorization: str | None = Header(default=None)):
            manager._require_token(authorization)
            job_id = create_job(payload)
            return {"ok": True, "job_id": job_id, "status": "queued", "poll_after_ms": 700}

        @worker.post("/jobs/complete")
        def submit_job_complete(
            payload: WorkerJobBody,
            authorization: str | None = Header(default=None),
            request_id: str | None = Header(default=None, alias="X-Agent-Shadi-Request-ID"),
        ):
            """Accept one extraction request and return only its complete result.

            Unlike /jobs/stream, this endpoint intentionally emits no progress
            frames, SSE events, or polling URLs. The client makes one Worker API
            request per live-review message and waits for this JSON response.
            """
            manager._require_token(authorization)
            job_id = create_job(payload, request_id)
            deadline = time.monotonic() + 1200
            with manager._job_condition:
                while True:
                    manager._cleanup_jobs_locked()
                    job = manager._jobs.get(job_id)
                    if job is None:
                        raise HTTPException(404, "Remote extraction job expired before its result was returned.")
                    status = str(job.get("status") or "running")
                    if status == "completed":
                        result = job.get("result")
                        if not isinstance(result, dict) or "data" not in result:
                            raise HTTPException(502, "The remote worker completed without a valid extraction result.")
                        return {"ok": True, "job_id": job_id, "status": "completed", "result": result}
                    if status == "failed":
                        raise HTTPException(502, str(job.get("error") or "Remote extraction failed.")[:700])
                    if status == "cancelled":
                        raise HTTPException(409, "Remote extraction was cancelled.")
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        raise HTTPException(504, "Remote extraction exceeded the worker's 20-minute response limit.")
                    manager._job_condition.wait(timeout=min(remaining, 15.0))

        @worker.post("/jobs/stream")
        def submit_job_stream(
            payload: WorkerJobBody,
            authorization: str | None = Header(default=None),
            request_id: str | None = Header(default=None, alias="X-Agent-Shadi-Request-ID"),
        ):
            manager._require_token(authorization)
            job_id = create_job(payload, request_id)
            return StreamingResponse(
                manager._iter_job_events(job_id),
                media_type="text/event-stream",
                headers={
                    "Cache-Control": "no-cache, no-transform",
                    "Connection": "keep-alive",
                    "X-Accel-Buffering": "no",
                    "X-Agent-Shadi-Job-ID": job_id,
                },
            )

        @worker.get("/jobs/{job_id}")
        def read_job(job_id: str, authorization: str | None = Header(default=None)):
            manager._require_token(authorization)
            with manager._lock:
                manager._cleanup_jobs_locked()
                job = manager._jobs.get(job_id)
                if not job:
                    raise HTTPException(404, "Remote extraction job not found or expired.")
                result = {
                    "job_id": job_id, "status": job["status"], "phase": job.get("phase"),
                    "percent": job.get("percent", 0), "message": job.get("message", ""),
                    "events": list(job.get("events", []))[-5:],
                    "event_cursor": int(job.get("next_event_id") or 1) - 1,
                    "output_preview": job.get("output_preview", ""),
                    "error": job.get("error"),
                }
                if job["status"] == "completed":
                    result["result"] = job.get("result")
                return result

        @worker.get("/jobs/{job_id}/events")
        def stream_job_events(
            job_id: str,
            after: int = 0,
            authorization: str | None = Header(default=None),
            last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
        ):
            manager._require_token(authorization)
            cursor = after
            if last_event_id:
                try:
                    cursor = max(cursor, int(last_event_id))
                except (TypeError, ValueError):
                    raise HTTPException(400, "Last-Event-ID must be an integer.")
            with manager._lock:
                if job_id not in manager._jobs:
                    raise HTTPException(404, "Remote extraction job not found or expired.")
            return StreamingResponse(
                manager._iter_job_events(job_id, cursor),
                media_type="text/event-stream",
                headers={
                    "Cache-Control": "no-cache, no-transform",
                    "Connection": "keep-alive",
                    "X-Accel-Buffering": "no",
                    "X-Agent-Shadi-Job-ID": job_id,
                },
            )

        @worker.post("/jobs/{job_id}/cancel")
        def cancel_job(job_id: str, authorization: str | None = Header(default=None)):
            manager._require_token(authorization)
            schedule_expiry = False
            with manager._lock:
                job = manager._jobs.get(job_id)
                if not job:
                    raise HTTPException(404, "Remote extraction job not found.")
                if job.get("status") == "queued":
                    job.update({"status": "cancelled", "phase": "cancelled", "message": "Cancelled before processing.", "finished_at": time.time()})
                    manager._append_job_event_locked(job, "cancelled", {
                        "job_id": job_id, "status": "cancelled", "phase": "cancelled", "percent": 100,
                        "message": job["message"],
                    })
                    schedule_expiry = True
                elif job.get("status") == "running":
                    job["cancel_requested"] = True
                    job["message"] = "Cancellation requested; waiting for the model operation to reach a safe checkpoint."
                result = {"ok": True, "status": job.get("status")}
            if schedule_expiry:
                manager._schedule_job_expiry(job_id)
            return result

        return worker

    def _require_token(self, authorization: str | None) -> None:
        token = ""
        if authorization and authorization.lower().startswith("bearer "):
            token = authorization[7:].strip()
        if not token or not self._token_valid(token):
            raise HTTPException(401, "Remote compute session expired or is invalid. Connect to the server again.")

    def _execute_job(self, job_id: str, payload: dict[str, Any]) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job or job.get("status") == "cancelled":
                return
            job.update({"status": "running", "phase": "starting", "percent": 1, "message": "Preparing the extraction request."})
        try:
            if self._model_check is None:
                raise RemoteComputeError("The host model check is not configured.")
            model_state = self._model_check()
            if not model_state.get("ok"):
                raise RemoteComputeError(str(model_state.get("message") or "The host's local model is not ready."))

            def report(update: dict[str, Any]) -> None:
                with self._job_condition:
                    current = self._jobs.get(job_id)
                    if not current:
                        raise RemoteComputeError("The remote job no longer exists.")
                    if current.get("cancel_requested"):
                        raise RemoteComputeError("The remote extraction was cancelled by the client.")

                    phase = str(update.get("phase") or "processing")[:80]
                    percent = max(0, min(100, int(update.get("percent") or current.get("percent") or 0)))
                    message = str(update.get("message") or "Processing on the remote GPU.")[:240]
                    event = update.get("event") if isinstance(update.get("event"), dict) else None
                    event_payload = None
                    output_delta = ""
                    output_reset = False
                    now_mono = time.monotonic()

                    if event:
                        event_payload = {
                            "kind": str(event.get("kind") or "condition")[:30],
                            "title": str(event.get("title") or "")[:120],
                            "message": str(event.get("message") or "")[:500],
                            "status": str(event.get("status") or "")[:30],
                        }
                        if event_payload["kind"] == "preview":
                            preview_text = str(event.get("preview") or "")
                            if event_payload["title"] == "Text sent to model":
                                event_payload["preview"] = preview_text[:4000]
                            else:
                                previous = str(current.get("output_preview") or "")
                                latest = preview_text[:12000]
                                output_reset = bool(previous and not latest.startswith(previous))
                                delta = latest[len(previous):] if latest.startswith(previous) else latest
                                current["output_preview"] = latest
                                if delta:
                                    current["pending_output_delta"] = str(current.get("pending_output_delta") or "") + delta
                                # Coalesce token-level callbacks into compact stream events.
                                pending = str(current.get("pending_output_delta") or "")
                                last_emit = float(current.get("last_stream_emit") or 0.0)
                                if len(pending) >= 128 or now_mono - last_emit >= 0.25:
                                    output_delta = pending
                                    current["pending_output_delta"] = ""
                                    current["last_stream_emit"] = now_mono

                    # Flush any waiting model text before a condition/stage or terminal update.
                    if event_payload and event_payload.get("kind") != "preview":
                        output_delta = output_delta or str(current.get("pending_output_delta") or "")
                        current["pending_output_delta"] = ""
                        if output_delta:
                            current["last_stream_emit"] = now_mono

                    current.update({
                        "phase": phase, "percent": percent, "message": message,
                        "events": (list(current.get("events") or []) + ([{
                            "title": event_payload.get("title", ""),
                            "message": event_payload.get("message", ""),
                            "status": event_payload.get("status", ""),
                        }] if event_payload and event_payload.get("kind") != "preview" else []))[-5:],
                    })

                    # Do not send a network frame for every token. The accumulated
                    # visible answer is emitted in bounded deltas at a modest cadence.
                    should_emit = bool(event_payload and event_payload.get("kind") != "preview")
                    should_emit = should_emit or bool(event_payload and event_payload.get("title") == "Text sent to model")
                    should_emit = should_emit or bool(output_delta)
                    if should_emit:
                        data = {
                            "job_id": job_id, "status": "running", "phase": phase,
                            "percent": percent, "message": message,
                        }
                        if event_payload:
                            data["event"] = event_payload
                        if output_delta:
                            data["output_delta"] = output_delta
                        if output_reset:
                            data["output_reset"] = True
                        self._append_job_event_locked(current, "progress", data)

            if self._extractor is None:
                raise RemoteComputeError("The remote extraction engine is unavailable.")
            result = self._extractor(
                str(payload["raw_text"]), payload.get("posted_at"), payload["workflow_config"], report
            )
            with self._lock:
                current = self._jobs.get(job_id)
                if current and current.get("cancel_requested"):
                    pending = str(current.get("pending_output_delta") or "")
                    current["pending_output_delta"] = ""
                    current.update({"status": "cancelled", "phase": "cancelled", "message": "Extraction cancelled at a safe checkpoint.", "finished_at": time.time()})
                    self._append_job_event_locked(current, "cancelled", {
                        "job_id": job_id, "status": "cancelled", "phase": "cancelled", "percent": 100,
                        "message": current["message"], "output_delta": pending,
                    })
                elif current:
                    pending = str(current.get("pending_output_delta") or "")
                    current["pending_output_delta"] = ""
                    current.update({"status": "completed", "phase": "completed", "percent": 100, "message": "Extraction completed. The result is ready on the client.", "result": result, "finished_at": time.time()})
                    self._append_job_event_locked(current, "completed", {
                        "job_id": job_id, "status": "completed", "phase": "completed", "percent": 100,
                        "message": current["message"], "output_delta": pending, "result": result,
                    })
        except Exception as exc:
            with self._lock:
                current = self._jobs.get(job_id)
                if current:
                    cancelled = current.get("cancel_requested") or "cancel" in str(exc).lower()
                    pending = str(current.get("pending_output_delta") or "")
                    current["pending_output_delta"] = ""
                    current.update({
                        "status": "cancelled" if cancelled else "failed",
                        "phase": "cancelled" if cancelled else "failed",
                        "percent": 100,
                        "message": "Extraction cancelled." if cancelled else "Remote extraction failed.",
                        "error": str(exc)[:700],
                        "finished_at": time.time(),
                    })
                    self._append_job_event_locked(current, "cancelled" if cancelled else "failed", {
                        "job_id": job_id, "status": current["status"], "phase": current["phase"],
                        "percent": 100, "message": current["message"], "error": current["error"],
                        "output_delta": pending,
                    })
        finally:
            self._schedule_job_expiry(job_id)

    def _future_finished(self, future: Any) -> None:
        with self._lock:
            self._active_futures.discard(future)
            should_stop = self._stopping and not any(j.get("status") in {"queued", "running"} for j in self._jobs.values())
        if should_stop:
            threading.Thread(target=self._finalize_stop, name="shadi-compute-stop", daemon=True).start()

    def _read_tunnel_output(self, process: subprocess.Popen[str]) -> None:
        try:
            assert process.stdout is not None
            for line in process.stdout:
                self._tunnel_lines.put(line.rstrip()[:1000])
        except Exception:
            pass

    def _start_private_worker_api(self) -> int:
        self._worker_app = self._build_worker_app()
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind(("127.0.0.1", 0))
        sock.listen(128)
        sock.setblocking(False)
        port = int(sock.getsockname()[1])
        # The worker is reachable through a local tunnel agent. Do not let
        # caller-supplied X-Forwarded-For / X-Real-IP headers rewrite the peer
        # address used by the shared login-failure throttle.
        config = uvicorn.Config(
            self._worker_app, host="127.0.0.1", port=port, log_level="warning",
            access_log=False, lifespan="off", proxy_headers=False,
        )
        server = uvicorn.Server(config)
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, name="shadi-private-compute-api", daemon=True)
        self._worker_socket, self._worker_server, self._worker_thread, self._worker_port = sock, server, thread, port
        thread.start()
        deadline = time.time() + 8
        while time.time() < deadline:
            if server.started:
                return port
            if not thread.is_alive():
                raise RemoteComputeError("The private compute API could not start.")
            time.sleep(0.05)
        raise RemoteComputeError("The private compute API did not become ready in time.")

    def start_host(
        self,
        password: str,
        model_check: Callable[[], dict[str, Any]],
        extractor: Callable[[str, str | None, dict[str, Any], Callable[[dict[str, Any]], None]], dict[str, Any]],
        max_concurrent_jobs: int = 1,
        tunnel_provider: str = "ngrok",
        ngrok_authtoken: str | None = None,
    ) -> dict[str, Any]:
        if len(password) < 16:
            raise RemoteComputeError("Use a password or passphrase with at least 16 characters.")
        provider = str(tunnel_provider or "ngrok").strip().lower()
        if provider not in {"ngrok", "cloudflare_quick_tunnel"}:
            raise RemoteComputeError("Choose ngrok (stable free address) or Cloudflare Quick Tunnel (temporary test address).")
        if provider == "ngrok":
            if ngrok_authtoken:
                self.configure_ngrok_token(ngrok_authtoken)
            binary = shutil.which("ngrok")
            if not binary:
                raise RemoteComputeError("The ngrok CLI was not found. Install the official ngrok Linux agent and make sure `ngrok` is on PATH.")
            auth_token = str(self._host_config.get("ngrok_authtoken") or "")
            if not auth_token:
                raise RemoteComputeError("Paste your ngrok authtoken from the ngrok dashboard. Agent Shadi saves it locally on this computer; it is never sent to the remote client.")
        else:
            binary = shutil.which("cloudflared")
            auth_token = ""
            if not binary:
                raise RemoteComputeError("cloudflared was not found. Install Cloudflare Tunnel to use the temporary fallback address.")

        with self._lock:
            if self._shutdown_complete:
                raise RemoteComputeError("The application is shutting down. Restart Agent Shadi before hosting.")
            if self._host_enabled and self._accepting:
                return self.status()
            if self._starting:
                raise RemoteComputeError("Remote Compute hosting is already starting.")
            if self._stopping:
                raise RemoteComputeError("The previous hosting session is still finishing its active jobs.")
            self._starting = True
        try:
            self._ensure_host_credentials(password)
            model_state = model_check()
            if not model_state.get("ok"):
                raise RemoteComputeError(str(model_state.get("message") or "Configure and test a local model on this computer before hosting."))
            with self._lock:
                self._extractor = extractor
                self._model_check = model_check
                self._max_concurrent_jobs = max(1, min(2, int(max_concurrent_jobs)))
                self._executor = ThreadPoolExecutor(max_workers=self._max_concurrent_jobs, thread_name_prefix="shadi-remote-compute")
                self._jobs = {}
                self._tunnel_lines = queue.Queue()
                self._last_tunnel_error = ""
                self._stopping = False
                self._active_tunnel_provider = provider
                self._host_config["tunnel_provider"] = provider
                self._write_private_json(self.host_file, self._host_config)
            port = self._start_private_worker_api()

            if provider == "ngrok":
                command = [binary, "http", str(port), "--log", "stdout", "--log-format", "json", "--log-level", "info"]
                child_env = os.environ.copy()
                # The ngrok secret is supplied through the documented environment
                # variable, never as a command-line argument or a log message.
                child_env["NGROK_AUTHTOKEN"] = auth_token
                tunnel_name = "ngrok"
                pattern = re.compile(
                    r"https://[a-z0-9][a-z0-9-]*\.ngrok-free\.(?:dev|app)|https://[a-z0-9][a-z0-9-]*\.ngrok\.app",
                    re.I,
                )
            else:
                command = [binary, "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{port}"]
                child_env = None
                tunnel_name = "cloudflared"
                pattern = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com", re.I)

            process = subprocess.Popen(
                command,
                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, bufsize=1, env=child_env,
            )
            self._tunnel_process = process
            self._tunnel_reader = threading.Thread(target=self._read_tunnel_output, args=(process,), name=f"shadi-{tunnel_name}-reader", daemon=True)
            self._tunnel_reader.start()
            deadline = time.monotonic() + 60
            address = None
            seen: list[str] = []
            while time.monotonic() < deadline:
                if process.poll() is not None:
                    break
                try:
                    line = self._tunnel_lines.get(timeout=0.35)
                    seen.append(line)
                    match = pattern.search(line)
                    if match:
                        address = match.group(0)
                        break
                except queue.Empty:
                    continue
            if not address:
                detail = " | ".join(seen[-5:]) or "No public tunnel URL was reported."
                if provider == "ngrok":
                    raise RemoteComputeError(f"ngrok did not report your assigned stable development domain. Check the authtoken, account status and ngrok agent logs: {detail[:700]}")
                raise RemoteComputeError(f"Cloudflare Quick Tunnel did not become ready: {detail[:900]}")
            with self._lock:
                self._public_address = address
                self._host_enabled = True
                self._accepting = True

            # Free ngrok accounts show a browser interstitial on public HTTP/S
            # endpoints. Agent Shadi is an API client, so the bypass header is
            # sent on the programmatic health request and all subsequent calls.
            ready = False
            last_probe = "No response from the public endpoint."
            ready_deadline = time.monotonic() + 40
            while time.monotonic() < ready_deadline:
                try:
                    with httpx.Client(timeout=6, follow_redirects=False, trust_env=False) as client:
                        check = client.get(
                            f"{address}/health",
                            headers=self.NGROK_BYPASS_HEADERS if provider == "ngrok" else {},
                        )
                    if check.status_code == 200 and check.headers.get("content-type", "").lower().startswith("application/json") and check.json().get("ok"):
                        ready = True
                        break
                    content_type = check.headers.get("content-type", "")
                    if "text/html" in content_type:
                        last_probe = "The tunnel returned an HTML interstitial instead of the private compute JSON API."
                    else:
                        last_probe = f"The public endpoint returned HTTP {check.status_code}."
                except Exception as exc:
                    last_probe = f"{type(exc).__name__}: {str(exc)[:180]}"
                time.sleep(1.0)
            if not ready:
                if provider == "ngrok":
                    raise RemoteComputeError(
                        "ngrok created your stable address, but the API health check did not pass. "
                        f"Last check: {last_probe} Check the ngrok interstitial/API header handling and local internet connection."
                    )
                raise RemoteComputeError(
                    "Cloudflare created an address but the private compute API did not become reachable through it. "
                    f"Last check: {last_probe}"
                )
            with self._lock:
                self._starting = False
            return self.status()
        except Exception as exc:
            self._stop_tunnel_process()
            self._stop_worker_api()
            executor = self._executor
            self._executor = None
            if executor:
                executor.shutdown(wait=False, cancel_futures=True)
            with self._lock:
                self._public_address = None
                self._host_enabled = False
                self._accepting = False
                self._starting = False
                self._active_tunnel_provider = None
                self._last_tunnel_error = str(exc)[:900]
            raise

    def stop_host(self) -> dict[str, Any]:
        with self._lock:
            if not self._host_enabled:
                if self._starting:
                    self._last_tunnel_error = "Hosting is still starting. Wait for the address to appear before stopping."
                return self.status()
            self._accepting = False
            self._stopping = True
            for job_id, job in self._jobs.items():
                if job.get("status") == "queued":
                    cancel_message = "Hosting was stopped before this job started."
                    job.update({
                        "status": "cancelled", "phase": "cancelled",
                        "message": cancel_message, "finished_at": time.time(),
                    })
                    self._append_job_event_locked(job, "cancelled", {
                        "job_id": job_id, "status": "cancelled", "phase": "cancelled",
                        "percent": int(job.get("percent") or 0), "message": cancel_message,
                    })
            active = any(job.get("status") == "running" for job in self._jobs.values())
            if not active:
                threading.Thread(target=self._finalize_stop, name="shadi-compute-stop", daemon=True).start()
            return self.status()

    def _finalize_stop(self) -> None:
        # Keep the authenticated job API and SSE stream alive briefly after the
        # final model operation completes. Tearing down the tunnel immediately
        # can otherwise interrupt a client before its terminal event is received.
        with self._lock:
            if self._stop_finalizing or not self._stopping:
                return
            if any(j.get("status") in {"queued", "running"} for j in self._jobs.values()):
                return
            self._stop_finalizing = True
        time.sleep(self.STOP_RESULT_DRAIN_SECONDS)
        with self._lock:
            if self._shutdown_complete or not self._stopping:
                self._stop_finalizing = False
                return
            if any(j.get("status") in {"queued", "running"} for j in self._jobs.values()):
                self._stop_finalizing = False
                return
            self._host_enabled = False
            self._accepting = False
            self._stopping = False
            self._public_address = None
            self._active_tunnel_provider = None
            self._jobs.clear()
            executor = self._executor
            self._executor = None
            self._stop_finalizing = False
        self._stop_tunnel_process()
        self._stop_worker_api()
        if executor:
            executor.shutdown(wait=False, cancel_futures=True)

    def _stop_tunnel_process(self) -> None:
        process = self._tunnel_process
        reader = self._tunnel_reader
        self._tunnel_process = None
        self._tunnel_reader = None
        if process:
            if process.poll() is None:
                try:
                    process.terminate()
                    process.wait(timeout=4)
                except Exception:
                    try:
                        process.kill()
                        process.wait(timeout=2)
                    except Exception:
                        pass
            # Close the pipe after the child exits. This releases the reader
            # thread and avoids an unclosed-file ResourceWarning on shutdown.
            if process.stdout is not None:
                try:
                    process.stdout.close()
                except OSError:
                    pass
        if reader and reader.is_alive():
            reader.join(timeout=2)

    def _stop_worker_api(self) -> None:
        server, thread, sock = self._worker_server, self._worker_thread, self._worker_socket
        self._worker_server = self._worker_thread = self._worker_socket = None
        self._worker_app = None
        self._worker_port = None
        if server:
            server.should_exit = True
        if thread and thread.is_alive():
            thread.join(timeout=5)
        if sock:
            try:
                sock.close()
            except OSError:
                pass

    def shutdown(self) -> None:
        """Stop the tunnel and in-process worker when Agent Shadi exits."""
        with self._lock:
            if self._shutdown_complete:
                return
            self._shutdown_complete = True
            self._accepting = False
            self._host_enabled = False
            self._stopping = False
            self._starting = False
            self._public_address = None
            self._active_tunnel_provider = None
            for job in self._jobs.values():
                if job.get("status") == "queued":
                    job.update({"status": "cancelled", "phase": "cancelled", "message": "Agent Shadi closed before this job started.", "finished_at": time.time()})
                elif job.get("status") == "running":
                    job["cancel_requested"] = True
            executor = self._executor
            self._executor = None
        # Tear down the public route first so no new request can arrive while
        # the worker API is being stopped. This is intentionally not an OS daemon.
        self._stop_tunnel_process()
        self._stop_worker_api()
        if executor:
            executor.shutdown(wait=False, cancel_futures=True)

    def connect_client(self, address: str, password: str) -> dict[str, Any]:
        base_url = self._normalise_address(address)
        try:
            response = httpx.post(
                f"{base_url}/auth/login", json={"password": password},
                headers=self.NGROK_BYPASS_HEADERS, timeout=15, follow_redirects=False,
            )
            if response.status_code == 401:
                raise RemoteComputeError("The server password is incorrect.")
            if response.status_code >= 400:
                detail = response.json().get("detail", response.text[:300]) if "application/json" in response.headers.get("content-type", "") else response.text[:300]
                raise RemoteComputeError(f"The server refused the connection ({response.status_code}): {detail}")
            body = response.json()
            token = str(body.get("access_token") or "")
            if not token:
                raise RemoteComputeError("The server did not return an access token.")
            session = httpx.get(
                f"{base_url}/session", headers=self._remote_headers(token),
                timeout=15, follow_redirects=False,
            )
            session.raise_for_status()
            session_state = session.json()
            if not session_state.get("ok") or not session_state.get("accepting"):
                raise RemoteComputeError("The remote server authenticated the password but is not accepting extraction jobs.")
            self._client_config = {"base_url": base_url, "token": token, "connected_at": int(time.time()), "label": urlparse(base_url).hostname or "Remote server"}
            self._client_health_cache = None
            self._client_health_failure_count = 0
            self._write_private_json(self.client_file, self._client_config)
            return self._client_info()
        except RemoteComputeError:
            raise
        except httpx.HTTPStatusError as exc:
            detail = exc.response.text[:300] if exc.response is not None else str(exc)
            raise RemoteComputeError(f"The remote server did not accept the authenticated session: {detail}") from exc
        except httpx.HTTPError as exc:
            raise RemoteComputeError(f"Could not connect to the remote Agent Shadi server: {str(exc)[:400]}") from exc
        except (ValueError, TypeError) as exc:
            raise RemoteComputeError("The remote server returned an invalid response.") from exc

    def disconnect_client(self) -> dict[str, Any]:
        self._client_config = {}
        self._client_health_cache = None
        try:
            self.client_file.unlink(missing_ok=True)
        except OSError:
            pass
        return self._client_info()

    @staticmethod
    def _iter_sse_payloads(response: httpx.Response, deadline: float | None = None):
        event_id = 0
        data_lines: list[str] = []
        for raw_line in response.iter_lines():
            if deadline is not None and time.monotonic() >= deadline:
                return
            line = raw_line.decode("utf-8", errors="replace") if isinstance(raw_line, bytes) else str(raw_line)
            if not line:
                if data_lines:
                    try:
                        payload = json.loads("\n".join(data_lines))
                    except (json.JSONDecodeError, TypeError):
                        payload = None
                    if isinstance(payload, dict):
                        yield event_id, payload
                event_id = 0
                data_lines = []
                continue
            if line.startswith(":"):
                continue
            if line.startswith("id:"):
                try:
                    event_id = int(line[3:].strip())
                except ValueError:
                    event_id = 0
            elif line.startswith("data:"):
                data_lines.append(line[5:].lstrip())
        if data_lines:
            try:
                payload = json.loads("\n".join(data_lines))
            except (json.JSONDecodeError, TypeError):
                payload = None
            if isinstance(payload, dict):
                yield event_id, payload

    def extract_complete(
        self,
        local_extractor: Callable[[], dict[str, Any]],
        raw_text: str,
        posted_at: str | None,
        workflow_config: dict[str, Any],
        timeout_seconds: int = 900,
    ) -> dict[str, Any]:
        """Run a remote extraction through one request/one complete response.

        This transport is intended for high-volume live review over metered
        tunnels. It deliberately performs no per-job health probe, SSE
        subscription, reconnect, status GET, or polling request.
        """
        config = self._client_config
        if not config.get("base_url") or not config.get("token"):
            return local_extractor()

        base_url, token = str(config["base_url"]), str(config["token"])
        allowed = {
            "profile", "fields", "prompt", "examples", "preprocessing",
            "split_mode", "delimiter", "rules", "extraction_mode",
            "include_source_date", "auto_deduplicate_exact",
        }
        safe_config = {key: value for key, value in workflow_config.items() if key in allowed}
        request_id = uuid.uuid4().hex
        headers = {
            **self._remote_headers(token),
            "X-Agent-Shadi-Request-ID": request_id,
        }
        timeout_limit = max(60, min(int(timeout_seconds) + 90, 1290))
        timeout = httpx.Timeout(connect=20, read=timeout_limit, write=35, pool=20)
        payload = {
            "raw_text": raw_text,
            "posted_at": posted_at,
            "workflow_config": safe_config,
        }
        try:
            with httpx.Client(timeout=timeout, follow_redirects=False) as client:
                response = client.post(
                    f"{base_url}/jobs/complete",
                    headers=headers,
                    json=payload,
                )
            if response.status_code == 401:
                raise RemoteComputeError(
                    "Remote compute access expired. Reconnect to the server with its password."
                )
            if response.status_code == 404:
                raise RemoteComputeError(
                    "The connected Remote Compute host does not support one-response live extraction. "
                    "Update Agent Shadi on the host and reconnect."
                )
            if response.status_code >= 400:
                try:
                    detail = response.json().get("detail", response.text[:400])
                except (ValueError, TypeError):
                    detail = response.text[:400]
                raise RemoteComputeError(
                    f"Remote extraction failed ({response.status_code}): {str(detail)[:500]}"
                )
            try:
                body = response.json()
            except (ValueError, TypeError) as exc:
                raise RemoteComputeError("The remote worker returned an invalid response.") from exc
            if not isinstance(body, dict):
                raise RemoteComputeError("The remote worker returned an invalid response.")
            result = body.get("result")
            if body.get("status") != "completed" or not isinstance(result, dict) or "data" not in result:
                raise RemoteComputeError("The remote worker returned an incomplete extraction result.")
            return result
        except RemoteComputeError:
            raise
        except httpx.TimeoutException as exc:
            raise RemoteComputeError(
                "Remote extraction timed out while waiting for the complete result. "
                "The host may still be processing the message; check the queue before retrying."
            ) from exc
        except httpx.HTTPError as exc:
            raise RemoteComputeError(
                f"Remote extraction connection failed before a complete result was received: {str(exc)[:400]}"
            ) from exc

    def _extract_polling_legacy(
        self, client: httpx.Client, base_url: str, headers: dict[str, str], raw_text: str,
        posted_at: str | None, safe_config: dict[str, Any], progress_callback: Callable[[dict[str, Any]], None] | None,
        timeout_seconds: int,
    ) -> dict[str, Any]:
        """Compatibility path for older hosts that do not expose the SSE endpoint."""
        timeout = httpx.Timeout(connect=20, read=35, write=35, pool=20)
        response = client.post(
            f"{base_url}/jobs", headers=headers,
            json={"raw_text": raw_text, "posted_at": posted_at, "workflow_config": safe_config},
        )
        if response.status_code == 401:
            raise RemoteComputeError("Remote compute access expired. Reconnect to the server with its password.")
        if response.status_code >= 400:
            detail = response.json().get("detail", response.text[:300]) if "application/json" in response.headers.get("content-type", "") else response.text[:300]
            raise RemoteComputeError(f"Remote server rejected the extraction job ({response.status_code}): {detail}")
        job_id = str(response.json().get("job_id") or "")
        if not job_id:
            raise RemoteComputeError("Remote server did not return a job ID.")
        started = time.monotonic()
        while time.monotonic() - started < max(60, min(int(timeout_seconds) + 60, 1200)):
            time.sleep(1.2)
            poll = client.get(f"{base_url}/jobs/{job_id}", headers=headers)
            if poll.status_code == 401:
                raise RemoteComputeError("Remote compute session expired while waiting for the result. Reconnect to the server.")
            poll.raise_for_status()
            state = poll.json()
            if progress_callback:
                progress_callback({
                    "phase": state.get("phase") or "remote_processing",
                    "percent": state.get("percent", 0),
                    "message": state.get("message") or "Processing on the remote GPU.",
                    "preview": state.get("output_preview") or "",
                })
            if state.get("status") == "completed":
                result = state.get("result")
                if not isinstance(result, dict) or "data" not in result:
                    raise RemoteComputeError("The remote worker returned an incomplete extraction result.")
                return result
            if state.get("status") == "failed":
                raise RemoteComputeError(str(state.get("error") or "Remote extraction failed."))
            if state.get("status") == "cancelled":
                raise RemoteComputeError("Remote extraction was cancelled.")
        try:
            client.post(f"{base_url}/jobs/{job_id}/cancel", headers=headers)
        except httpx.HTTPError:
            pass
        raise RemoteComputeError("Remote extraction timed out. The host may still be finishing a model request.")

    @classmethod
    def _remote_stream_retry_delay(cls, attempt: int) -> float:
        """Bound reconnect traffic during tunnel/network outages."""
        exponent = max(0, min(int(attempt), 16))
        return min(
            cls.REMOTE_STREAM_RETRY_INITIAL_SECONDS * (2 ** exponent),
            cls.REMOTE_STREAM_RETRY_MAX_SECONDS,
        )

    def extract(self, local_extractor: Callable[[], dict[str, Any]], raw_text: str, posted_at: str | None,
                workflow_config: dict[str, Any], progress_callback: Callable[[dict[str, Any]], None] | None = None,
                timeout_seconds: int = 900) -> dict[str, Any]:
        config = self._client_config
        if not config.get("base_url") or not config.get("token"):
            return local_extractor()
        base_url, token = str(config["base_url"]), str(config["token"])
        headers = self._remote_headers(token)
        # Only send extraction-relevant configuration. Collector credentials,
        # channel lists, browser connector sessions and source configuration stay local.
        allowed = {"profile", "fields", "prompt", "examples", "preprocessing", "split_mode", "delimiter",
                   "rules", "extraction_mode", "include_source_date", "auto_deduplicate_exact"}
        safe_config = {key: value for key, value in workflow_config.items() if key in allowed}
        timeout = httpx.Timeout(connect=20, read=45, write=35, pool=20)
        deadline = time.monotonic() + max(60, min(int(timeout_seconds) + 60, 1200))
        job_id = ""
        last_event_id = 0
        output_preview = ""
        request_method = "POST"
        request_path = f"{base_url}/jobs/stream"
        request_json = {"raw_text": raw_text, "posted_at": posted_at, "workflow_config": safe_config}
        request_id = uuid.uuid4().hex
        stream_headers = {**headers, "X-Agent-Shadi-Request-ID": request_id}
        fallback_to_polling = False
        reconnect_attempt = 0

        def wait_before_reconnect() -> None:
            nonlocal reconnect_attempt
            delay = self._remote_stream_retry_delay(reconnect_attempt)
            reconnect_attempt = min(reconnect_attempt + 1, 16)
            remaining = max(0.0, deadline - time.monotonic())
            if remaining:
                time.sleep(min(delay, remaining))

        try:
            with httpx.Client(timeout=timeout, follow_redirects=False) as client:
                while time.monotonic() < deadline:
                    try:
                        if request_method == "POST":
                            stream_context = client.stream("POST", request_path, headers=stream_headers, json=request_json)
                        else:
                            stream_context = client.stream("GET", request_path, headers=headers, params={"after": last_event_id})
                        with stream_context as response:
                            if request_method == "POST" and response.status_code == 404:
                                fallback_to_polling = True
                                break
                            if response.status_code == 401:
                                raise RemoteComputeError("Remote compute access expired. Reconnect to the server with its password.")
                            if response.status_code >= 400:
                                detail = response.text[:400] or f"HTTP {response.status_code}"
                                raise RemoteComputeError(f"Remote compute stream was rejected ({response.status_code}): {detail}")
                            job_id = job_id or str(response.headers.get("X-Agent-Shadi-Job-ID") or "")
                            if not job_id and request_method == "POST":
                                raise RemoteComputeError("The remote server opened a stream without returning a job ID.")
                            for event_id, state in self._iter_sse_payloads(response, deadline):
                                if event_id:
                                    last_event_id = max(last_event_id, event_id)
                                if state.get("job_id"):
                                    job_id = str(state["job_id"])
                                if state.get("output_reset"):
                                    output_preview = ""
                                delta = str(state.get("output_delta") or "")
                                if delta:
                                    output_preview = (output_preview + delta)[:12000]
                                event = state.get("event") if isinstance(state.get("event"), dict) else None
                                if event and event.get("kind") == "preview" and event.get("title") != "Text sent to model":
                                    event = {**event, "preview": output_preview}
                                if progress_callback:
                                    update = {
                                        "phase": state.get("phase") or "remote_processing",
                                        "percent": state.get("percent", 0),
                                        "message": state.get("message") or "Processing on the remote GPU.",
                                    }
                                    if event:
                                        update["event"] = event
                                    if output_preview and delta:
                                        update["preview"] = output_preview
                                    progress_callback(update)
                                status = str(state.get("status") or "running")
                                if status == "completed":
                                    result = state.get("result")
                                    if not isinstance(result, dict) or "data" not in result:
                                        raise RemoteComputeError("The remote worker returned an incomplete extraction result.")
                                    return result
                                if status == "failed":
                                    raise RemoteComputeError(str(state.get("error") or "Remote extraction failed."))
                                if status == "cancelled":
                                    raise RemoteComputeError("Remote extraction was cancelled.")
                            # A normally closed stream without a terminal event is
                            # reattached below using its last acknowledged event ID.
                            if request_method == "POST" and job_id:
                                request_method = "GET"
                                request_path = f"{base_url}/jobs/{job_id}/events"
                            elif request_method == "GET" and not job_id:
                                raise RemoteComputeError("The remote compute stream closed before identifying the job.")
                            # A clean EOF without a terminal event is also a reconnect;
                            # do not spin up requests if a tunnel repeatedly closes.
                            wait_before_reconnect()
                    except RemoteComputeError:
                        raise
                    except httpx.HTTPError:
                        if request_method == "POST" and not job_id:
                            # Retry the same idempotency key: if the first request
                            # reached the host, it returns the same job instead of
                            # starting a duplicate extraction.
                            wait_before_reconnect()
                            continue
                        # The job continues on the host. Resume from the last SSE ID;
                        # never submit the same source message a second time.
                        request_method = "GET"
                        request_path = f"{base_url}/jobs/{job_id}/events"
                        wait_before_reconnect()
                if fallback_to_polling:
                    return self._extract_polling_legacy(
                        client, base_url, headers, raw_text, posted_at, safe_config,
                        progress_callback, timeout_seconds,
                    )
                if job_id:
                    try:
                        client.post(f"{base_url}/jobs/{job_id}/cancel", headers=headers)
                    except httpx.HTTPError:
                        pass
                raise RemoteComputeError("Remote extraction timed out. The host may still be finishing a model request.")
        except RemoteComputeError:
            raise
        except httpx.HTTPStatusError as exc:
            detail = exc.response.text[:400] if exc.response is not None else str(exc)
            raise RemoteComputeError(f"Remote compute request failed: {detail}") from exc
        except httpx.HTTPError as exc:
            raise RemoteComputeError(f"Remote compute connection was interrupted: {str(exc)[:400]}") from exc


def _base64_placeholder() -> None:
    """Keeps static analyzers from treating the module's token encoding as dynamic code."""
    return None

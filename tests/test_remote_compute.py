from __future__ import annotations

import asyncio
import io
import os
import tempfile
import time
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import httpx

from app.remote_compute import RemoteComputeError, RemoteComputeManager, WorkerJobBody


class RemoteComputeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="shadi-remote-compute-")
        self.data = Path(self.temp.name)
        self.manager = RemoteComputeManager(self.data)

    def tearDown(self):
        self.manager.shutdown()
        self.temp.cleanup()

    def test_password_is_hashed_and_long_lived_token_is_revoked_on_password_change(self):
        password = "correct-horse-battery-staple-2026"
        self.manager._ensure_host_credentials(password)
        stored = self.manager.host_file.read_text(encoding="utf-8")
        self.assertNotIn(password, stored)
        self.assertTrue(self.manager._verify_password(password))
        token = self.manager._issue_token()
        self.assertTrue(self.manager._token_valid(token))
        self.manager.change_password(password, "a-new-and-different-passphrase-2026")
        self.assertFalse(self.manager._token_valid(token))
        self.assertTrue(self.manager._verify_password("a-new-and-different-passphrase-2026"))
        self.assertEqual(self.manager.host_file.stat().st_mode & 0o777, 0o600)

    def test_login_rate_limit_ignores_spoofed_forwarding_headers(self):
        async def run():
            password = "remote-compute-login-rate-limit-test"
            self.manager._ensure_host_credentials(password)
            self.manager._host_enabled = True
            self.manager._accepting = True
            app = self.manager._build_worker_app()
            transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 43125))
            async with httpx.AsyncClient(transport=transport, base_url="http://worker.test") as client:
                for index in range(8):
                    response = await client.post(
                        "/auth/login",
                        headers={
                            "cf-connecting-ip": f"198.51.100.{index + 1}",
                            "x-forwarded-for": f"203.0.113.{index + 1}",
                            "x-real-ip": f"192.0.2.{index + 1}",
                        },
                        json={"password": "incorrect-password"},
                    )
                    self.assertEqual(response.status_code, 401)
                blocked = await client.post("/auth/login", json={"password": password})
                self.assertEqual(blocked.status_code, 429)
            self.assertEqual(set(self.manager._login_failures), {"127.0.0.1"})

        asyncio.run(run())

    def test_existing_password_configuration_repairs_missing_token_signing_secret(self):
        password = "existing-host-config-passphrase-2026"
        self.manager._ensure_host_credentials(password)
        old_token = self.manager._issue_token()
        self.manager._host_config.pop("token_secret", None)
        self.manager._write_private_json(self.manager.host_file, self.manager._host_config)

        with self.assertRaises(RemoteComputeError):
            self.manager._issue_token()
        self.assertFalse(self.manager._token_valid(old_token))

        self.manager._ensure_host_credentials(password)
        repaired_secret = self.manager._host_config.get("token_secret")
        self.assertIsInstance(repaired_secret, str)
        self.assertGreaterEqual(len(repaired_secret), 32)
        self.assertTrue(self.manager._token_valid(self.manager._issue_token()))
        saved = self.manager._read_json(self.manager.host_file)
        self.assertEqual(saved.get("token_secret"), repaired_secret)

    def test_existing_idempotent_request_resumes_when_host_stops_accepting_or_queue_is_full(self):
        import hashlib
        import json

        password = "idempotent-retry-test-password-2026"
        self.manager._ensure_host_credentials(password)
        self.manager._host_enabled = True
        self.manager._accepting = False
        self.manager.MAX_QUEUED_JOBS = 1
        safe_config = {"fields": [{"name": "title"}]}
        raw_text = "Synthetic retry source"
        fingerprint_source = json.dumps(
            {"raw_text": raw_text, "posted_at": None, "workflow_config": safe_config},
            ensure_ascii=False, sort_keys=True, separators=(",", ":"),
        ).encode("utf-8")
        fingerprint = hashlib.sha256(fingerprint_source).hexdigest()
        existing_id = "already-accepted-job"
        self.manager._jobs[existing_id] = {
            "id": existing_id, "status": "queued", "client_request_id": "retry-request-1",
            "request_fingerprint": fingerprint,
        }

        app = self.manager._build_worker_app()
        endpoint = next(route.endpoint for route in app.routes if getattr(route, "path", "") == "/jobs/stream")
        token = self.manager._issue_token()
        response = endpoint(
            payload=WorkerJobBody(raw_text=raw_text, posted_at=None, workflow_config=safe_config),
            authorization=f"Bearer {token}",
            request_id="retry-request-1",
        )
        self.assertEqual(response.headers["X-Agent-Shadi-Job-ID"], existing_id)

    def test_remote_stream_retry_backoff_is_exponential_and_bounded(self):
        delays = [self.manager._remote_stream_retry_delay(i) for i in range(8)]
        self.assertEqual(delays, [1.0, 2.0, 4.0, 8.0, 16.0, 30.0, 30.0, 30.0])

    def test_stopping_host_publishes_cancelled_event_for_queued_sse_job(self):
        job_id = "queued-stop-test"
        job = {
            "id": job_id, "status": "queued", "phase": "queued", "percent": 0,
            "message": "Waiting", "created_at": time.time(), "finished_at": None,
            "result": None, "error": None, "cancel_requested": False,
            "events": [], "output_preview": "", "pending_output_delta": "",
            "last_stream_emit": 0.0, "event_history": [], "next_event_id": 1,
        }
        with self.manager._lock:
            self.manager._host_enabled = True
            self.manager._accepting = True
            self.manager._jobs[job_id] = job
            self.manager._append_job_event_locked(job, "progress", {
                "job_id": job_id, "status": "queued", "phase": "queued",
                "percent": 0, "message": "Waiting",
            })

        with patch("app.remote_compute.threading.Thread") as thread_class:
            self.manager.stop_host()
            thread_class.return_value.start.assert_called_once()

        frames = list(self.manager._iter_job_events(job_id, after_event_id=1))
        self.assertEqual(len(frames), 1)
        self.assertIn("event: cancelled", frames[0])
        self.assertIn('"status":"cancelled"', frames[0])
        self.assertIn("Hosting was stopped before this job started.", frames[0])

    def test_address_validation_requires_https_for_remote_hosts(self):
        self.assertEqual(self.manager._normalise_address("https://worker.example.com/"), "https://worker.example.com")
        self.assertEqual(self.manager._normalise_address("http://127.0.0.1:8080"), "http://127.0.0.1:8080")
        with self.assertRaises(RemoteComputeError):
            self.manager._normalise_address("http://worker.example.com")
        with self.assertRaises(RemoteComputeError):
            self.manager._normalise_address("https://user:pass@worker.example.com")

    def test_worker_api_accepts_only_password_authenticated_extraction_jobs(self):
        async def run():
            password = "remote-compute-test-passphrase"
            self.manager._ensure_host_credentials(password)
            self.manager._host_enabled = True
            self.manager._accepting = True
            received_configs = []
            self.manager._extractor = lambda raw, posted, cfg, progress: (
                received_configs.append(dict(cfg)) or
                progress({"phase": "streaming", "percent": 65, "message": "Generating fields"})
                or {"data": {"title": "Test result"}, "warnings": [], "errors": [], "confidence": 0.94}
            )
            self.manager._model_check = lambda: {"ok": True}
            self.manager._executor = __import__("concurrent.futures").futures.ThreadPoolExecutor(max_workers=1)
            app = self.manager._build_worker_app()
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url="http://worker.test") as client:
                self.assertEqual((await client.get("/health")).json()["service"], "agent-shadi-compute")
                denied = await client.post("/jobs", json={"raw_text": "hello", "workflow_config": {"fields": [{"name": "title"}]}})
                self.assertEqual(denied.status_code, 401)
                login = await client.post("/auth/login", json={"password": password})
                self.assertEqual(login.status_code, 200)
                token = login.json()["access_token"]
                headers = {"Authorization": f"Bearer {token}"}
                session = await client.get("/session", headers=headers)
                self.assertEqual(session.status_code, 200)
                submitted = await client.post("/jobs", headers=headers, json={
                    "raw_text": "Example message", "posted_at": "2026-12-02",
                    "workflow_config": {"profile": "custom", "fields": [{"name": "title", "type": "string"}], "prompt": "Extract title", "collector": {"password": "MUST_NOT_REACH_EXTRACTOR"}},
                })
                self.assertEqual(submitted.status_code, 200)
                job_id = submitted.json()["job_id"]
                final = None
                for _ in range(50):
                    response = await client.get(f"/jobs/{job_id}", headers=headers)
                    self.assertEqual(response.status_code, 200)
                    final = response.json()
                    if final["status"] in {"completed", "failed", "cancelled"}:
                        break
                    await asyncio.sleep(0.02)
                self.assertEqual(final["status"], "completed")
                self.assertEqual(final["result"]["data"]["title"], "Test result")
                self.assertEqual(received_configs[0]["profile"], "custom")
                self.assertNotIn("collector", received_configs[0])
                self.assertNotIn("Example message", self.manager.host_file.read_text(encoding="utf-8"))
                unknown = await client.get("/api/bootstrap")
                self.assertEqual(unknown.status_code, 404)
        asyncio.run(run())


    def test_client_health_detects_revoked_or_expired_saved_session(self):
        self.manager._client_config = {
            "base_url": "https://worker.example.com",
            "token": "old.token",
            "connected_at": int(time.time()),
        }
        response = Mock(status_code=401)
        with patch("app.remote_compute.httpx.get", return_value=response) as get:
            result = self.manager.client_health()
        self.assertEqual(get.call_args.kwargs["headers"]["ngrok-skip-browser-warning"], "1")
        self.assertTrue(result["connected"])
        self.assertFalse(result["online"])
        self.assertTrue(result["auth_expired"])

    def test_client_health_success_is_cached_for_ten_minutes_and_manual_refresh_bypasses_cache(self):
        self.manager._client_config = {
            "base_url": "https://worker.example.com",
            "token": "valid.token",
            "connected_at": int(time.time()),
        }
        response = Mock(status_code=200)
        response.json.return_value = {"ok": True, "accepting": True}
        response.raise_for_status.return_value = None
        with patch("app.remote_compute.time.monotonic", return_value=1000.0), \
             patch("app.remote_compute.httpx.get", return_value=response) as get:
            self.assertTrue(self.manager.client_health()["online"])
            self.assertTrue(self.manager.client_health()["online"])
            self.assertEqual(get.call_count, 1)
            # The explicit refresh action bypasses the display cache.
            self.assertTrue(self.manager.client_health(force=True)["online"])
            self.assertEqual(get.call_count, 2)
        with patch("app.remote_compute.time.monotonic", return_value=1601.0), \
             patch("app.remote_compute.httpx.get", return_value=response) as get:
            self.assertTrue(self.manager.client_health()["online"])
            self.assertEqual(get.call_count, 1)

    def test_client_health_failures_use_bounded_exponential_backoff(self):
        self.manager._client_config = {
            "base_url": "https://worker.example.com",
            "token": "expired.token",
            "connected_at": int(time.time()),
        }
        with patch("app.remote_compute.httpx.get", side_effect=httpx.ConnectError("offline")) as get:
            with patch("app.remote_compute.time.monotonic", return_value=1000.0):
                self.assertFalse(self.manager.client_health()["online"])
                self.assertFalse(self.manager.client_health()["online"])
                self.assertEqual(get.call_count, 1)
            with patch("app.remote_compute.time.monotonic", return_value=1029.0):
                self.assertFalse(self.manager.client_health()["online"])
                self.assertEqual(get.call_count, 1)
            with patch("app.remote_compute.time.monotonic", return_value=1030.0):
                self.assertFalse(self.manager.client_health()["online"])
                self.assertEqual(get.call_count, 2)
            with patch("app.remote_compute.time.monotonic", return_value=1089.0):
                self.assertFalse(self.manager.client_health()["online"])
                self.assertEqual(get.call_count, 2)
            with patch("app.remote_compute.time.monotonic", return_value=1090.0):
                self.assertFalse(self.manager.client_health()["online"])
                self.assertEqual(get.call_count, 3)
        self.assertEqual(self.manager._client_health_failure_count, 3)

    def test_hosting_is_manual_and_shutdown_closes_tunnel_and_worker(self):
        fake = self.data / "fake-cloudflared"
        fake.write_text("#!/bin/sh\nprintf '%s\\n' 'https://test-host.trycloudflare.com'\nexec sleep 30\n", encoding="utf-8")
        fake.chmod(0o700)
        self.assertFalse(self.manager.status()["host"]["enabled"])
        self.assertFalse(self.manager.status()["host"]["starting"])
        self.assertIsNone(self.manager._worker_thread)

        ready = httpx.Response(200, headers={"content-type": "application/json"}, json={"ok": True})
        with patch("app.remote_compute.shutil.which", return_value=str(fake)), \
             patch("app.remote_compute.httpx.Client") as client_cls:
            client_cls.return_value.__enter__.return_value.get.return_value = ready
            result = self.manager.start_host(
                "correct-horse-battery-staple-remote",
                model_check=lambda: {"ok": True},
                extractor=lambda raw, posted, cfg, progress: {"data": {"ok": True}},
                max_concurrent_jobs=1,
                tunnel_provider="cloudflare_quick_tunnel",
            )
            self.assertTrue(result["host"]["accepting"])
            self.assertEqual(result["host"]["tunnel_provider"], "cloudflare_quick_tunnel")
            self.manager.shutdown()
        self.assertFalse(self.manager._host_enabled)
        self.assertIsNone(self.manager._tunnel_process)
        self.assertIsNone(self.manager._worker_thread)


    def test_ngrok_authtoken_is_saved_privately_and_never_reported_in_status(self):
        token = "2sample_ngrok_authtoken_abcdefghijklmnopqrstuvwxyz"
        self.manager.configure_ngrok_token(token)
        saved = self.manager.host_file.read_text(encoding="utf-8")
        self.assertIn(token, saved)
        self.assertEqual(self.manager.host_file.stat().st_mode & 0o777, 0o600)
        status = str(self.manager.status())
        self.assertNotIn(token, status)
        self.assertTrue(self.manager.status()["host"]["ngrok_configured"])

    def test_ngrok_uses_account_assigned_stable_domain_and_env_token(self):
        token = "2sample_ngrok_authtoken_abcdefghijklmnopqrstuvwxyz"
        fake = self.data / "fake-ngrok"
        fake.write_text("#!/bin/sh\nprintf '%s\\n' '{\"msg\":\"started tunnel\",\"url\":\"https://agent-shadi-demo.ngrok-free.dev\"}'\nexec sleep 30\n", encoding="utf-8")
        fake.chmod(0o700)
        process = Mock()
        process.stdout = io.StringIO('{"msg":"started tunnel","url":"https://agent-shadi-demo.ngrok-free.dev"}\n')
        process.poll.return_value = None
        process.wait.return_value = 0
        response = httpx.Response(200, headers={"content-type": "application/json"}, json={"ok": True})
        with patch("app.remote_compute.shutil.which", side_effect=lambda name: str(fake) if name == "ngrok" else None), \
             patch("app.remote_compute.subprocess.Popen", return_value=process) as popen, \
             patch("app.remote_compute.httpx.Client") as client_cls:
            client = client_cls.return_value.__enter__.return_value
            client.get.return_value = response
            result = self.manager.start_host(
                "correct-horse-battery-staple-ngrok",
                model_check=lambda: {"ok": True},
                extractor=lambda raw, posted, cfg, progress: {"data": {"ok": True}},
                max_concurrent_jobs=1,
                tunnel_provider="ngrok",
                ngrok_authtoken=token,
            )
            self.assertTrue(result["host"]["accepting"])
            self.assertEqual(result["host"]["public_address"], "https://agent-shadi-demo.ngrok-free.dev")
            args, kwargs = popen.call_args
            self.assertEqual(args[0][1], "http")
            self.assertNotIn(token, " ".join(args[0]))
            self.assertEqual(kwargs["env"]["NGROK_AUTHTOKEN"], token)
            self.assertEqual(client.get.call_args.kwargs["headers"]["ngrok-skip-browser-warning"], "1")
            self.manager.shutdown()

    def test_ngrok_interstitial_bypass_header_is_added_to_client_login_and_session(self):
        login_response = httpx.Response(200, json={"access_token": "test-token"}, request=httpx.Request("POST", "https://agent-shadi-demo.ngrok-free.dev/auth/login"))
        session_response = httpx.Response(200, json={"ok": True, "accepting": True}, request=httpx.Request("GET", "https://agent-shadi-demo.ngrok-free.dev/session"))
        with patch("app.remote_compute.httpx.post", return_value=login_response) as post, \
             patch("app.remote_compute.httpx.get", return_value=session_response) as get:
            self.manager.connect_client("https://agent-shadi-demo.ngrok-free.dev", "valid-server-password-2026")
        self.assertEqual(post.call_args.kwargs["headers"]["ngrok-skip-browser-warning"], "1")
        self.assertEqual(get.call_args.kwargs["headers"]["ngrok-skip-browser-warning"], "1")


    def test_remote_extraction_uses_one_authenticated_sse_request_and_forwards_output(self):
        self.manager._client_config = {
            "base_url": "https://agent-shadi-demo.ngrok-free.dev",
            "token": "test-token",
            "connected_at": int(time.time()),
        }

        class FakeResponse:
            status_code = 200
            headers = {"X-Agent-Shadi-Job-ID": "job-stream-1"}
            text = ""

            def iter_lines(self):
                import json
                events = [
                    (1, "progress", {"job_id": "job-stream-1", "status": "running", "phase": "preprocessing", "percent": 20, "message": "Preparing", "event": {"kind": "condition", "title": "Normalize", "message": "Digits normalized", "status": "done"}}),
                    (2, "progress", {"job_id": "job-stream-1", "status": "running", "phase": "streaming", "percent": 60, "message": "Generating", "output_delta": '{"title": "Remote'}),
                    (3, "completed", {"job_id": "job-stream-1", "status": "completed", "phase": "completed", "percent": 100, "message": "Done", "result": {"data": {"title": "Remote result"}}}),
                ]
                for sequence, kind, payload in events:
                    yield f"id: {sequence}"
                    yield f"event: {kind}"
                    yield "data: " + json.dumps(payload)
                    yield ""

        class FakeStreamContext:
            def __enter__(self):
                return FakeResponse()
            def __exit__(self, *_args):
                return False

        progress = []
        with patch("app.remote_compute.httpx.Client") as client_cls:
            client = client_cls.return_value.__enter__.return_value
            client.stream.return_value = FakeStreamContext()
            result = self.manager.extract(
                local_extractor=lambda: {"data": {"title": "local"}},
                raw_text="Example source message",
                posted_at=None,
                workflow_config={"fields": [{"name": "title"}], "collector": {"private": "must-not-be-sent"}},
                progress_callback=progress.append,
                timeout_seconds=60,
            )
        self.assertEqual(result["data"]["title"], "Remote result")
        self.assertEqual(client.stream.call_count, 1)
        args, kwargs = client.stream.call_args
        self.assertEqual(args[0], "POST")
        self.assertTrue(args[1].endswith("/jobs/stream"))
        self.assertEqual(kwargs["headers"]["ngrok-skip-browser-warning"], "1")
        self.assertEqual(kwargs["headers"]["Authorization"], "Bearer test-token")
        self.assertRegex(kwargs["headers"]["X-Agent-Shadi-Request-ID"], r"^[0-9a-f]{32}$")
        self.assertNotIn("collector", kwargs["json"]["workflow_config"])
        self.assertEqual(progress[0]["event"]["title"], "Normalize")
        self.assertEqual(progress[1]["preview"], '{"title": "Remote')

    def test_remote_stream_reconnects_from_last_event_without_resubmitting(self):
        self.manager._client_config = {
            "base_url": "https://agent-shadi-demo.ngrok-free.dev",
            "token": "test-token",
            "connected_at": int(time.time()),
        }

        class Response:
            status_code = 200
            headers = {"X-Agent-Shadi-Job-ID": "job-resume-1"}
            text = ""
            def __init__(self, fail_after_progress=False):
                self.fail_after_progress = fail_after_progress
            def iter_lines(self):
                import json
                first = {"job_id": "job-resume-1", "status": "running", "phase": "streaming", "percent": 50, "message": "Still running"}
                yield "id: 4"
                yield "event: progress"
                yield "data: " + json.dumps(first)
                yield ""
                if self.fail_after_progress:
                    raise httpx.ReadError("test network interruption")
                final = {"job_id": "job-resume-1", "status": "completed", "phase": "completed", "percent": 100,
                         "message": "Done", "result": {"data": {"title": "Recovered result"}}}
                yield "id: 5"
                yield "event: completed"
                yield "data: " + json.dumps(final)
                yield ""

        class Context:
            def __init__(self, response): self.response = response
            def __enter__(self): return self.response
            def __exit__(self, *_args): return False

        with patch("app.remote_compute.httpx.Client") as client_cls, patch("app.remote_compute.time.sleep") as sleep:
            client = client_cls.return_value.__enter__.return_value
            client.stream.side_effect = [Context(Response(True)), Context(Response(False))]
            result = self.manager.extract(
                local_extractor=lambda: {"data": {"title": "local"}},
                raw_text="Synthetic source", posted_at=None,
                workflow_config={"fields": [{"name": "title"}]}, timeout_seconds=60,
            )
        self.assertEqual(result["data"]["title"], "Recovered result")
        self.assertEqual(client.stream.call_count, 2)
        first_args, first_kwargs = client.stream.call_args_list[0]
        second_args, second_kwargs = client.stream.call_args_list[1]
        self.assertEqual(first_args[0], "POST")
        self.assertTrue(first_args[1].endswith("/jobs/stream"))
        self.assertEqual(second_args[0], "GET")
        self.assertTrue(second_args[1].endswith("/jobs/job-resume-1/events"))
        sleep.assert_called_once_with(1.0)
        self.assertEqual(second_kwargs["params"], {"after": 4})

    def test_remote_client_falls_back_to_polling_only_for_older_hosts(self):
        self.manager._client_config = {
            "base_url": "https://legacy-worker.example.com",
            "token": "test-token",
            "connected_at": int(time.time()),
        }

        class Context:
            def __enter__(self):
                return httpx.Response(404, text="Not Found", request=httpx.Request("POST", "https://legacy-worker.example.com/jobs/stream"))
            def __exit__(self, *_args): return False

        submitted = httpx.Response(200, json={"job_id": "legacy-job"}, request=httpx.Request("POST", "https://legacy-worker.example.com/jobs"))
        completed = httpx.Response(200, json={"status": "completed", "phase": "completed", "percent": 100,
                                               "result": {"data": {"title": "Legacy result"}}},
                                   request=httpx.Request("GET", "https://legacy-worker.example.com/jobs/legacy-job"))
        with patch("app.remote_compute.httpx.Client") as client_cls, patch("app.remote_compute.time.sleep"):
            client = client_cls.return_value.__enter__.return_value
            client.stream.return_value = Context()
            client.post.return_value = submitted
            client.get.return_value = completed
            result = self.manager.extract(
                local_extractor=lambda: {"data": {"title": "local"}},
                raw_text="Synthetic source", posted_at=None,
                workflow_config={"fields": [{"name": "title"}]}, timeout_seconds=60,
            )
        self.assertEqual(result["data"]["title"], "Legacy result")
        client.post.assert_called_once()
        self.assertTrue(client.post.call_args.args[0].endswith("/jobs"))
        client.get.assert_called_once()

    def test_authenticated_sse_worker_stream_preserves_condition_messages_and_result(self):
        async def run():
            password = "remote-sse-test-passphrase-2026"
            self.manager._ensure_host_credentials(password)
            self.manager._host_enabled = True
            self.manager._accepting = True

            def extractor(raw, posted, cfg, progress):
                progress({"phase": "preprocessing", "percent": 24, "message": "Preparing source",
                          "event": {"kind": "condition", "title": "Normalize source", "message": "Persian digits converted", "status": "done"}})
                progress({"phase": "streaming", "percent": 60, "message": "Model response",
                          "event": {"kind": "preview", "title": "Visible model output", "message": "Generated answer", "status": "active", "preview": '{"title": "Synthetic'} })
                progress({"phase": "streaming", "percent": 65, "message": "Model response",
                          "event": {"kind": "preview", "title": "Visible model output", "message": "Generated answer", "status": "active", "preview": '{"title": "Synthetic item"}'}})
                progress({"phase": "validating", "percent": 90, "message": "Validating fields",
                          "event": {"kind": "condition", "title": "Validate title", "message": "String value accepted", "status": "passed"}})
                return {"data": {"title": "Synthetic item"}, "warnings": [], "errors": [], "confidence": 0.99}

            extraction_calls = []
            def counted_extractor(*args):
                extraction_calls.append(1)
                return extractor(*args)

            self.manager._extractor = counted_extractor
            self.manager._model_check = lambda: {"ok": True}
            self.manager._executor = __import__("concurrent.futures").futures.ThreadPoolExecutor(max_workers=1)
            app = self.manager._build_worker_app()
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url="http://worker.test") as client:
                denied = await client.post("/jobs/stream", json={"raw_text": "Synthetic source", "workflow_config": {"fields": [{"name": "title"}]}})
                self.assertEqual(denied.status_code, 401)
                token = self.manager._issue_token()
                headers = {"Authorization": f"Bearer {token}"}
                request_headers = {**headers, "X-Agent-Shadi-Request-ID": "same-client-request-0001"}
                async with client.stream("POST", "/jobs/stream", headers=request_headers, json={
                    "raw_text": "Synthetic source",
                    "workflow_config": {"profile": "custom", "fields": [{"name": "title", "type": "string"}]},
                }) as response:
                    self.assertEqual(response.status_code, 200, await response.aread())
                    self.assertEqual(response.headers.get("content-type", "").split(";")[0], "text/event-stream")
                    job_id = response.headers.get("x-agent-shadi-job-id")
                    self.assertTrue(job_id)
                    lines = [line async for line in response.aiter_lines()]
                frames = []
                event_id = 0
                event_name = "message"
                data_lines = []
                import json
                for line in lines:
                    if line.startswith("id:"):
                        event_id = int(line[3:].strip())
                    elif line.startswith("event:"):
                        event_name = line[6:].strip()
                    elif line.startswith("data:"):
                        data_lines.append(line[5:].strip())
                    elif not line and data_lines:
                        frames.append((event_id, event_name, json.loads("\n".join(data_lines))))
                        data_lines = []
                self.assertTrue(frames)
                event_payloads = [frame[2] for frame in frames]
                condition = next(item["event"] for item in event_payloads if item.get("event", {}).get("title") == "Normalize source")
                self.assertEqual(condition["message"], "Persian digits converted")
                self.assertTrue(any(item.get("output_delta") for item in event_payloads))
                final = frames[-1]
                self.assertEqual(final[1], "completed")
                self.assertEqual(final[2]["result"]["data"]["title"], "Synthetic item")

                # The reconnect endpoint replays from a caller-provided event cursor.
                resumed = await client.get(f"/jobs/{job_id}/events?after=0", headers=headers)
                self.assertEqual(resumed.status_code, 200)
                self.assertIn("event: completed", resumed.text)

                # The same request ID and payload must return the original job, not
                # submit a duplicate extraction after a client-side disconnect.
                async with client.stream("POST", "/jobs/stream", headers=request_headers, json={
                    "raw_text": "Synthetic source",
                    "workflow_config": {"profile": "custom", "fields": [{"name": "title", "type": "string"}]},
                }) as duplicate:
                    self.assertEqual(duplicate.status_code, 200)
                    self.assertEqual(duplicate.headers.get("x-agent-shadi-job-id"), job_id)
                    await duplicate.aread()

                # Reusing a request ID for different message/config data is rejected.
                changed = await client.post("/jobs/stream", headers=request_headers, json={
                    "raw_text": "Different synthetic source",
                    "workflow_config": {"profile": "custom", "fields": [{"name": "title", "type": "string"}]},
                })
                self.assertEqual(changed.status_code, 409)
                self.assertEqual(len(extraction_calls), 1)

                traffic = self.manager.status()["traffic"]
                self.assertGreaterEqual(traffic["worker_api_requests_since_start"], 5)
                self.assertGreater(traffic["worker_request_body_bytes_since_start"], 0)
                self.assertGreater(traffic["worker_response_payload_bytes_since_start"], 0)
                self.assertEqual(
                    traffic["worker_application_payload_bytes_since_start"],
                    traffic["worker_request_body_bytes_since_start"]
                    + traffic["worker_response_payload_bytes_since_start"],
                )

        asyncio.run(run())

    def test_sse_idle_stream_emits_a_heartbeat(self):
        self.manager.JOB_STREAM_HEARTBEAT_SECONDS = 0.01
        job = {
            "status": "running", "phase": "streaming", "percent": 40,
            "message": "Waiting for model tokens.", "event_history": [], "next_event_id": 1,
        }
        self.manager._jobs["heartbeat-job"] = job
        frame = next(self.manager._iter_job_events("heartbeat-job"))
        self.assertEqual(frame, ": keepalive\n\n")

    def test_client_health_reuses_recent_successful_check(self):
        self.manager._client_config = {
            "base_url": "https://agent-shadi-demo.ngrok-free.dev",
            "token": "test-token",
            "connected_at": int(time.time()),
        }
        response = Mock(status_code=200)
        response.json.return_value = {"ok": True, "accepting": True}
        with patch("app.remote_compute.httpx.get", return_value=response) as get:
            first = self.manager.client_health()
            second = self.manager.client_health()
        self.assertTrue(first["online"])
        self.assertTrue(second["online"])
        get.assert_called_once()

    def test_ngrok_provider_requires_token_and_binary(self):
        with patch("app.remote_compute.shutil.which", return_value=None):
            with self.assertRaisesRegex(RemoteComputeError, "ngrok CLI was not found"):
                self.manager.start_host(
                    "correct-horse-battery-staple-ngrok",
                    model_check=lambda: {"ok": True},
                    extractor=lambda raw, posted, cfg, progress: {"data": {}},
                    tunnel_provider="ngrok",
                )
        with patch("app.remote_compute.shutil.which", return_value="/usr/bin/ngrok"):
            with self.assertRaisesRegex(RemoteComputeError, "Paste your ngrok authtoken"):
                self.manager.start_host(
                    "correct-horse-battery-staple-ngrok",
                    model_check=lambda: {"ok": True},
                    extractor=lambda raw, posted, cfg, progress: {"data": {}},
                    tunnel_provider="ngrok",
                )

    def test_job_queue_limit_is_enforced(self):
        async def run():
            password = "queue-limit-test-password-2026"
            self.manager._ensure_host_credentials(password)
            self.manager._host_enabled = True
            self.manager._accepting = True
            self.manager._extractor = lambda raw, posted, cfg, progress: {"data": {"ok": True}}
            self.manager._model_check = lambda: {"ok": True}
            self.manager._jobs = {str(i): {"status": "queued"} for i in range(self.manager.MAX_QUEUED_JOBS)}
            app = self.manager._build_worker_app()
            transport = httpx.ASGITransport(app=app)
            token = self.manager._issue_token()
            async with httpx.AsyncClient(transport=transport, base_url="http://worker.test") as client:
                response = await client.post("/jobs", headers={"Authorization": f"Bearer {token}"}, json={
                    "raw_text": "Queue test", "workflow_config": {"fields": [{"name": "ok"}]}
                })
                self.assertEqual(response.status_code, 429)
        asyncio.run(run())

    def test_stop_host_keeps_completed_result_available_during_client_fetch_grace(self):
        self.manager.STOP_RESULT_DRAIN_SECONDS = 0.12
        self.manager._host_enabled = True
        self.manager._accepting = False
        self.manager._stopping = True
        self.manager._jobs = {"job-1": {"status": "completed", "result": {"data": {"model": "done"}}}}
        thread = threading.Thread(target=self.manager._finalize_stop, daemon=True)
        thread.start()
        time.sleep(0.03)
        self.assertTrue(self.manager._host_enabled)
        self.assertIn("job-1", self.manager._jobs)
        self.assertEqual(self.manager._jobs["job-1"]["result"]["data"]["model"], "done")
        thread.join(timeout=2)
        self.assertFalse(thread.is_alive())
        self.assertFalse(self.manager._host_enabled)
        self.assertEqual(self.manager._jobs, {})

    def test_main_app_wires_all_extraction_paths_to_selected_compute(self):
        server_source = Path(__file__).resolve().parents[1] / "app" / "server.py"
        source = server_source.read_text(encoding="utf-8")
        self.assertIn('@app.post("/api/compute/host/start")', source)
        self.assertIn('@app.post("/api/compute/client/connect")', source)
        self.assertIn('@app.on_event("shutdown")', source)
        # Two direct calls remain by design: the local fallback closure and
        # the host-side extractor. All user-facing extraction paths go through
        # _extract_with_selected_compute.
        self.assertEqual(source.count("extract_one("), 2)
        self.assertGreaterEqual(source.count("_extract_with_selected_compute("), 5)

    def test_client_can_update_a_quick_tunnel_address_after_host_restart(self):
        app_js = Path(__file__).resolve().parents[1] / "app" / "static" / "app.js"
        source = app_js.read_text(encoding="utf-8")
        self.assertIn('id="computeReconnectAddress"', source)
        self.assertIn("connectServer($('#computeReconnectAddress').value.trim()", source)

    def test_public_worker_contract_is_separate_from_main_app(self):
        app = self.manager._build_worker_app()
        paths = {route.path for route in app.routes}
        self.assertIn("/health", paths)
        self.assertIn("/auth/login", paths)
        self.assertIn("/session", paths)
        self.assertIn("/jobs", paths)
        self.assertNotIn("/api/bootstrap", paths)
        self.assertNotIn("/api/workflows", paths)


    def test_extract_complete_uses_one_authenticated_worker_request_and_no_polling(self):
        self.manager._client_config = {
            "base_url": "https://agent-shadi-demo.ngrok-free.dev",
            "token": "test-token",
            "connected_at": int(time.time()),
        }
        response = Mock(status_code=200)
        response.json.return_value = {
            "ok": True, "status": "completed", "result": {"data": {"title": "Remote complete"}}
        }
        with patch("app.remote_compute.httpx.Client") as client_cls:
            client = client_cls.return_value.__enter__.return_value
            client.post.return_value = response
            result = self.manager.extract_complete(
                local_extractor=lambda: {"data": {"title": "local"}},
                raw_text="Persian source متن کامل",
                posted_at=None,
                workflow_config={
                    "fields": [{"name": "title"}],
                    "collector": {"private_token": "must-not-be-sent"},
                },
                timeout_seconds=180,
            )
        self.assertEqual(result["data"]["title"], "Remote complete")
        client.post.assert_called_once()
        self.assertTrue(client.post.call_args.args[0].endswith("/jobs/complete"))
        kwargs = client.post.call_args.kwargs
        self.assertEqual(kwargs["headers"]["Authorization"], "Bearer test-token")
        self.assertRegex(kwargs["headers"]["X-Agent-Shadi-Request-ID"], r"^[0-9a-f]{32}$")
        self.assertNotIn("collector", kwargs["json"]["workflow_config"])
        self.assertEqual(client.get.call_count, 0)
        self.assertEqual(client.stream.call_count, 0)

    def test_authenticated_complete_worker_endpoint_returns_full_result_in_one_response(self):
        async def run():
            password = "remote-complete-endpoint-test-password"
            self.manager._ensure_host_credentials(password)
            self.manager._host_enabled = True
            self.manager._accepting = True
            self.manager._model_check = lambda: {"ok": True}
            self.manager._extractor = lambda raw, posted, cfg, progress: {
                "data": {"title": raw}, "warnings": [], "errors": [], "confidence": 0.99
            }
            app = self.manager._build_worker_app()
            transport = httpx.ASGITransport(app=app)
            token = self.manager._issue_token()
            async with httpx.AsyncClient(transport=transport, base_url="http://worker.test") as client:
                response = await asyncio.wait_for(client.post(
                    "/jobs/complete",
                    headers={
                        "Authorization": f"Bearer {token}",
                        "X-Agent-Shadi-Request-ID": "one-complete-request",
                    },
                    json={
                        "raw_text": "Synthetic complete response",
                        "posted_at": None,
                        "workflow_config": {"fields": [{"name": "title"}]},
                    },
                ), timeout=15)
            self.assertEqual(response.status_code, 200, response.text)
            payload = response.json()
            self.assertEqual(payload["status"], "completed")
            self.assertEqual(payload["result"]["data"]["title"], "Synthetic complete response")
            self.assertNotIn("events", payload)
            self.assertNotIn("poll_after_ms", payload)

        asyncio.run(run())


if __name__ == "__main__":
    unittest.main(verbosity=2)

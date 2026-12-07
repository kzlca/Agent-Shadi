import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

import app.server as server


ROOT = Path(__file__).resolve().parents[1]
STATIC = ROOT / "app" / "static"


class StandaloneReviewStudioTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(server.app, base_url="http://127.0.0.1:8765")

    def test_studio_route_serves_versioned_full_viewport_page(self):
        response = self.client.get("/review-studio")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIn("REVIEW STUDIO", response.text)
        self.assertIn('id="rsSourceText"', response.text)
        self.assertIn('id="rsFieldsList"', response.text)
        self.assertIn("/static/review-studio.js?v=", response.text)
        self.assertIn("/static/review-studio.css?v=", response.text)

    def test_main_dashboard_opens_studio_in_a_separate_spacious_window(self):
        html = (STATIC / "index.html").read_text(encoding="utf-8")
        js = (STATIC / "app.js").read_text(encoding="utf-8")
        self.assertIn('data-view="review"', html)
        self.assertIn("window.open(target.toString(),'AgentShadiReviewStudio'", js)
        self.assertIn("window.screen?.availWidth", js)
        self.assertIn("window.screen?.availHeight", js)
        self.assertNotIn("launchReviewDesk", js)
        self.assertNotIn("/api/review/launch", js)

    def test_legacy_launch_compatibility_endpoint_is_local_origin_only_and_does_not_spawn_terminal(self):
        with patch("app.server._launch_review_terminal", create=True) as launch:
            blocked = self.client.post("/api/review/launch")
            self.assertEqual(blocked.status_code, 403)
            opened = self.client.post("/api/review/launch", headers={"Origin": "http://127.0.0.1:8765"})
        self.assertEqual(opened.status_code, 200, opened.text)
        self.assertEqual(opened.json()["mode"], "browser_window")
        self.assertEqual(opened.json()["url"], "/review-studio")
        launch.assert_not_called()

    def test_live_review_recognizes_remote_status_auto_extracts_and_avoids_worker_progress_poll(self):
        app_js = (STATIC / "app.js").read_text(encoding="utf-8")
        studio_js = (STATIC / "review-studio.js").read_text(encoding="utf-8")
        self.assertIn("['online','remote_online'].includes(health.status)", app_js)
        self.assertIn("queueMicrotask(()=>runLiveExtraction(current.id))", app_js)
        self.assertNotIn("/review/live/${messageId}/progress", app_js)
        self.assertNotIn("/review/live/${message.id}/progress", studio_js)
        self.assertIn("prefetchNextPage()", studio_js)
        self.assertIn("autoExtract:true", studio_js)
        self.assertIn("async function extractSelected()", studio_js)

    def test_studio_has_input_safe_keyboard_actions_undo_and_bidirectional_source_fields(self):
        studio_js = (STATIC / "review-studio.js").read_text(encoding="utf-8")
        html = (STATIC / "review_studio.html").read_text(encoding="utf-8")
        self.assertIn("function isTypingTarget(target)", studio_js)
        self.assertIn("document.addEventListener('keydown'", studio_js)
        self.assertIn("undoLast()", studio_js)
        self.assertIn("key==='a'", studio_js)
        self.assertIn("key==='r'", studio_js)
        self.assertIn('id="rsUndo"', html)
        self.assertIn('id="rsSourceText" dir="auto"', html)
        self.assertIn("dir=\"auto\"", studio_js)

    def test_live_review_server_uses_one_complete_result_request_without_health_probe(self):
        import inspect
        source = inspect.getsource(server.extract_live_review_message)
        self.assertIn("single_request=True", source)
        self.assertNotIn("REMOTE_COMPUTE.client_health", source)

    def test_terminal_review_programs_are_not_shipped(self):
        retired = [
            "review.sh", "review_windows.bat", "review_macos.command",
            "review_tui.py", "review_terminal.py", "review_launcher.py",
            "install_review_launcher.sh",
        ]
        for name in retired:
            self.assertFalse((ROOT / name).exists(), name)


if __name__ == "__main__":
    unittest.main()

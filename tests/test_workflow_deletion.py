'''Isolated API/UI tests for safe workflow deletion and compact live progress.

The API test runs in a child process with a disposable STRUCTURA_FLOW_DATA path;
it never imports the application server into the unittest discovery process and
cannot modify the user's real database.
'''
from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

ISOLATED_API_TEST = r'''
from fastapi.testclient import TestClient
from unittest.mock import patch
from app import server

server.init_db()
with TestClient(server.app) as client:
    original_workflows = client.get("/api/workflows").json()
    assert len(original_workflows) == 3, original_workflows
    original_settings = None
    with server.conn() as db:
        original_settings = [tuple(row) for row in db.execute("SELECT key,value_json FROM settings ORDER BY key")]

    created = client.post("/api/workflows", json={"name":"Disposable deletion test","template":"custom"})
    assert created.status_code == 200, created.text
    wid = created.json()["id"]
    # Workflow deletion intentionally removes database-owned rows but retains
    # workflow-scoped source archives for explicit local cleanup.
    archive_dir = server.DATA / "collectors" / wid
    archive_dir.mkdir(parents=True, exist_ok=True)
    archive_marker = archive_dir / "synthetic-archive.jsonl"
    archive_marker.write_text('{"text":"Synthetic retained archive"}\n', encoding="utf-8")

    # Collection/operator pause must block deletion.
    server.COLLECT_STATE[wid] = {"status":"operator_paused"}
    blocked_collection = client.delete(f"/api/workflows/{wid}")
    assert blocked_collection.status_code == 409, blocked_collection.text
    server.COLLECT_STATE.pop(wid, None)

    now = server.now()
    message_id = "delete-test-message"
    record_id = "delete-test-record"
    with server.conn() as db:
        db.execute(
            "INSERT INTO runs(id,workflow_id,kind,status,total,processed,failed,logs_json) VALUES(?,?,?,'running',1,0,0,'[]')",
            ("delete-test-active-run",wid,"extraction"),
        )
    blocked_run = client.delete(f"/api/workflows/{wid}")
    assert blocked_run.status_code == 409, blocked_run.text

    # A paused extraction run is still an active run and must also block deletion.
    with server.conn() as db:
        db.execute("UPDATE runs SET status='paused' WHERE id=?", ("delete-test-active-run",))
    blocked_paused_run = client.delete(f"/api/workflows/{wid}")
    assert blocked_paused_run.status_code == 409, blocked_paused_run.text

    with server.conn() as db:
        db.execute("UPDATE runs SET status='completed',finished_at=? WHERE id=?", (now,"delete-test-active-run"))
        db.execute(
            "INSERT INTO runs(id,workflow_id,kind,status,total,processed,failed,logs_json) VALUES(?,?,?,'completed',1,1,0,'[]')",
            ("delete-test-historical-run",wid,"extraction"),
        )
        db.execute(
            "INSERT INTO messages(id,workflow_id,source,source_ref,posted_at,raw_text,processed_text,fingerprint,status,error,created_at,source_group_id,source_group_label) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (message_id,wid,"Test source","test:1",None,"Test message","Test message","delete-test-fingerprint","processed",None,now,None,None),
        )
        db.execute(
            "INSERT INTO records(id,workflow_id,message_id,data_json,original_json,provenance_json,warnings_json,errors_json,confidence,status,engine,metadata_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (record_id,wid,message_id,'{"name":"Test"}','{"name":"Test"}','{}','[]','[]',0.9,'needs_review','test','{}',now,now),
        )
        db.execute(
            "INSERT INTO corrections(id,workflow_id,record_id,message_id,raw_text,original_json,corrected_json,changed_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
            ("delete-test-correction",wid,record_id,message_id,"Test message",'{}','{}','{}',now),
        )
        db.execute(
            "INSERT INTO cleanup_sessions(id,workflow_id,state_json,created_at,updated_at) VALUES(?,?,?,?,?)",
            ("delete-test-cleanup",wid,'{}',now,now),
        )
        db.execute(
            "INSERT INTO quality_actions(id,batch_id,workflow_id,entity_type,entity_id,action,before_json,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
            ("delete-test-quality","delete-test-quality",wid,"record",record_id,"edit",'{}',"test",now),
        )
        db.execute(
            "INSERT INTO collection_suppressions(workflow_id,fingerprint,source,source_ref,reason,created_at) VALUES(?,?,?,?,?,?)",
            (wid,"delete-test-suppression","Test source","test:1","test",now),
        )
        db.execute(
            "INSERT INTO web_connectors(id,workflow_id,name,url,description,config_json,version,created_at,updated_at) VALUES(?,?,?,?,?,?,1,?,?)",
            ("delete-test-connector",wid,"Test connector","https://example.test","test",'{}',now,now),
        )

    with patch.object(server.web_inspector_manager, "stop") as stop_inspector:
        deleted = client.delete(f"/api/workflows/{wid}")
        assert deleted.status_code == 200, deleted.text
        assert stop_inspector.call_count == 1, stop_inspector.call_count

    body = deleted.json()
    assert body["ok"] is True
    assert archive_marker.is_file()
    assert archive_marker.read_text(encoding="utf-8").startswith('{"text":"Synthetic retained archive"}')
    expected = {
        "corrections":1,"quality_actions":1,"cleanup_sessions":1,
        "collection_suppressions":1,"runs":2,"records":1,
        "messages":1,"web_connectors":1,
    }
    assert body["deleted_counts"] == expected, body["deleted_counts"]

    with server.conn() as db:
        assert db.execute("SELECT COUNT(*) FROM workflows WHERE id=?", (wid,)).fetchone()[0] == 0
        for table in expected:
            assert db.execute(f"SELECT COUNT(*) FROM {table} WHERE workflow_id=?", (wid,)).fetchone()[0] == 0, table
        assert [tuple(row) for row in db.execute("SELECT key,value_json FROM settings ORDER BY key")] == original_settings
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []

    # The API must never permit an empty workspace.
    remaining = client.get("/api/workflows").json()
    assert len(remaining) == 3
    for workflow in remaining[:-1]:
        response = client.delete(f"/api/workflows/{workflow['id']}")
        assert response.status_code == 200, response.text
    last = client.get("/api/workflows").json()
    assert len(last) == 1
    refused_last = client.delete(f"/api/workflows/{last[0]['id']}")
    assert refused_last.status_code == 409, refused_last.text

print("isolated workflow deletion API checks passed")
'''


class WorkflowDeletionTests(unittest.TestCase):
    def test_api_deletion_is_guarded_transactional_and_preserves_global_settings(self):
        with tempfile.TemporaryDirectory(prefix="agent-shadi-delete-test-") as data_dir:
            env = os.environ.copy()
            env["STRUCTURA_FLOW_DATA"] = data_dir
            env["PYTHONPATH"] = str(ROOT) + os.pathsep + env.get("PYTHONPATH", "")
            result = subprocess.run(
                [sys.executable, "-c", ISOLATED_API_TEST],
                cwd=ROOT,
                env=env,
                text=True,
                capture_output=True,
                timeout=60,
            )
            self.assertEqual(result.returncode, 0, result.stdout + "\n" + result.stderr)
            self.assertIn("isolated workflow deletion API checks passed", result.stdout)

    def test_compact_progress_and_workflow_delete_ui_are_present(self):
        js = (ROOT / "app/static/app.js").read_text(encoding="utf-8")
        css = (ROOT / "app/static/styles.css").read_text(encoding="utf-8")
        server = (ROOT / "app/server.py").read_text(encoding="utf-8")
        self.assertIn("function deleteSelectedWorkflow()", js)
        self.assertIn("deleteWorkflowBtn", js)
        self.assertIn('@app.delete("/api/workflows/{wid}")', server)
        self.assertIn("live-progress-compact", js)
        self.assertIn("Technical details", js)
        self.assertIn("data-live-bar", js)
        self.assertNotIn("data-live-steps", js)
        self.assertIn(".live-progress-compact", css)
        studio = (ROOT / "app/static/review-studio.js").read_text(encoding="utf-8")
        self.assertIn("FAST QUEUE", (ROOT / "app/static/review_studio.html").read_text(encoding="utf-8"))
        self.assertIn("prefetchNextPage()", studio)


if __name__ == "__main__":
    unittest.main()

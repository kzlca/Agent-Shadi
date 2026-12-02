"""Regression tests for workflow-defined Telegram/Rubika source groups."""
from __future__ import annotations

import json
import os
import tempfile
import unittest
import uuid
from pathlib import Path

# app.server reads STRUCTURA_FLOW_DATA when it is first imported. Give a clean
# import an isolated bootstrap directory, but restore the caller's environment
# immediately. If another test module imported app.server first, setUpClass
# below will redirect its DB_PATH explicitly before initializing this suite.
_previous_data_env = os.environ.get("STRUCTURA_FLOW_DATA")
_bootstrap_test_data = tempfile.TemporaryDirectory(prefix="agent-shadi-source-groups-import-")
os.environ["STRUCTURA_FLOW_DATA"] = _bootstrap_test_data.name
from app import server
from app.automation import collector_runner
if _previous_data_env is None:
    os.environ.pop("STRUCTURA_FLOW_DATA", None)
else:
    os.environ["STRUCTURA_FLOW_DATA"] = _previous_data_env


class SourceGroupTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # unittest imports test modules before running them. Another module
        # (for example test_api) may therefore import app.server before this
        # module sets its test environment. Redirect the already-imported
        # server module explicitly so these tests NEVER use the app's real DB.
        cls._original_data = server.DATA
        cls._original_db_path = server.DB_PATH
        cls._test_data = tempfile.TemporaryDirectory(prefix="agent-shadi-source-groups-test-")
        server.DATA = Path(cls._test_data.name).resolve()
        server.DATA.mkdir(parents=True, exist_ok=True)
        server.DB_PATH = server.DATA / "structura_flow.sqlite3"
        try:
            # These tests call API functions directly instead of entering the
            # FastAPI TestClient lifespan, so initialize this isolated DB here.
            server.init_db()
        except Exception:
            server.DATA = cls._original_data
            server.DB_PATH = cls._original_db_path
            cls._test_data.cleanup()
            raise

    @classmethod
    def tearDownClass(cls):
        # Do not leak the test DB path into later test classes in this process.
        server.DATA = cls._original_data
        server.DB_PATH = cls._original_db_path
        cls._test_data.cleanup()

    def test_group_vocabulary_rejects_duplicate_ids_and_labels(self):
        groups = server._validate_source_groups([
            {"id": "engineering", "label": "Engineering"},
            {"id": "design", "label": "Design"},
        ])
        self.assertEqual(groups[0], {"id": "engineering", "label": "Engineering"})
        with self.assertRaises(ValueError):
            server._validate_source_groups([
                {"id": "one", "label": "Engineering"},
                {"id": "two", "label": "engineering"},
            ])
        with self.assertRaises(ValueError):
            server._validate_source_groups([
                {"id": "same", "label": "Engineering"},
                {"id": "same", "label": "Design"},
            ])

    def test_channel_assignment_must_reference_a_saved_workflow_group(self):
        groups = [{"id": "jobs", "label": "Jobs"}]
        valid = server._validate_channels("telegram", [
            {"username": "jobs_feed", "source_group_id": "jobs"}
        ], groups)
        self.assertEqual(valid[0]["source_group_id"], "jobs")
        with self.assertRaises(ValueError):
            server._validate_channels("rubika", [
                {"username": "bad_group", "source_group_id": "missing"}
            ], groups)

    def test_legacy_real_estate_targets_map_to_sale_and_rental(self):
        workflow = {
            "template": "real_estate_fa",
            "config": {
                "profile": "real_estate_fa",
                "collector": {
                    "telegram_channels": [
                        {"username": "sales_feed", "deal_type": "sale"},
                        {"username": "rent_feed", "deal_type": "rent"},
                    ],
                    "rubika_channels": [],
                },
            },
        }
        migrated = server._collector_config_for_response(workflow)
        groups = {item["id"]: item["label"] for item in migrated["source_groups"]}
        self.assertEqual(groups["legacy-sale"], "Sale")
        self.assertEqual(groups["legacy-rental"], "Rental")
        self.assertEqual(migrated["telegram_channels"][0]["source_group_id"], "legacy-sale")
        self.assertEqual(migrated["telegram_channels"][1]["source_group_id"], "legacy-rental")
        # The GET compatibility view must not mutate/persist the old config.
        self.assertNotIn("source_groups", workflow["config"]["collector"])

    def test_collector_api_saves_shared_custom_groups_and_assignments(self):
        created = server.create_workflow(server.WorkflowCreate(name="Source group API test", template="custom"))
        wid = created["id"]
        payload = server.CollectorConfig(
            telegram_channels=[{
                "username": "engineering_feed",
                "source_group_id": "engineering",
            }],
            rubika_channels=[{
                "username": "design_feed",
                "source_group_id": "design",
            }],
            source_groups=[
                {"id": "engineering", "label": "Engineering Jobs"},
                {"id": "design", "label": "Design Work"},
            ],
            collection_policy={"mode": "all", "logic": "all", "rules": []},
            filter_mode="all",
        )
        saved = server.save_collector_config(wid, payload)
        self.assertEqual(saved["source_groups"], [
            {"id": "engineering", "label": "Engineering Jobs"},
            {"id": "design", "label": "Design Work"},
        ])
        self.assertEqual(saved["telegram_channels"][0]["source_group_id"], "engineering")
        self.assertEqual(saved["rubika_channels"][0]["source_group_id"], "design")
        self.assertIsNone(saved["telegram_channels"][0]["deal_type"])
        reread = server.get_collector_config(wid)
        self.assertEqual(reread["telegram_channels"][0]["source_group_id"], "engineering")
        start_collection_tool = next(
            item["function"] for item in server.AGENT_TOOL_SCHEMAS
            if item["function"]["name"] == "start_collection"
        )
        description = start_collection_tool["description"]
        self.assertIn("all configured saved targets", description)
        self.assertIn("sequentially", description)
        self.assertIn("manually select and verify", description)

    def test_generic_legacy_sale_default_is_not_guessed_as_a_group(self):
        workflow = {
            "template": "custom",
            "config": {
                "profile": "custom",
                "collector": {
                    "telegram_channels": [{"username": "jobs_feed", "deal_type": "sale"}],
                    "rubika_channels": [],
                },
            },
        }
        migrated = server._collector_config_for_response(workflow)
        self.assertEqual(migrated["source_groups"], [])
        self.assertIsNone(migrated["telegram_channels"][0]["source_group_id"])
        self.assertIsNone(migrated["telegram_channels"][0]["deal_type"])

        configured_generic = {
            "template": "custom",
            "config": {
                "profile": "custom",
                "collector": {
                    "source_groups": [],
                    "telegram_channels": [{"username": "another_jobs_feed", "deal_type": "sale"}],
                    "rubika_channels": [],
                },
            },
        }
        current_generic = server._collector_config_for_response(configured_generic)
        self.assertIsNone(current_generic["telegram_channels"][0]["deal_type"])

    def test_new_generic_targets_do_not_receive_implicit_sale_deal_type(self):
        saved = server._validate_channels("telegram", [
            {"username": "new_jobs_feed", "url": "https://web.telegram.org/k/#@new_jobs_feed"}
        ], [])
        self.assertIsNone(saved[0]["deal_type"])

    def test_message_database_has_additive_snapshot_columns_and_persists_values(self):
        with server.conn() as db:
            columns = {row["name"] for row in db.execute("PRAGMA table_info(messages)").fetchall()}
        self.assertIn("source_group_id", columns)
        self.assertIn("source_group_label", columns)

        created = server.create_workflow(server.WorkflowCreate(name="Source group persistence test", template="custom"))
        wid = created["id"]
        outcome = server.insert_message_detailed(
            wid,
            "Example message for source group snapshot",
            source="telegram:example_feed",
            source_ref="telegram:example_feed:123",
            source_group_id="group-engineering",
            source_group_label="Engineering Jobs",
        )
        self.assertTrue(outcome["added"], outcome)
        with server.conn() as db:
            row = db.execute(
                "SELECT source_group_id,source_group_label FROM messages WHERE id=?",
                (outcome["id"],),
            ).fetchone()
        self.assertEqual(row["source_group_id"], "group-engineering")
        self.assertEqual(row["source_group_label"], "Engineering Jobs")
        listed = next(item for item in server.get_messages(wid, limit=10) if item["id"] == outcome["id"])
        self.assertEqual(listed["source_group_label"], "Engineering Jobs")
        record_id = uuid.uuid4().hex
        with server.conn() as db:
            db.execute(
                "INSERT INTO records(id,workflow_id,message_id,data_json,original_json,provenance_json,warnings_json,errors_json,confidence,status,engine,metadata_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (record_id,wid,outcome["id"],"{}","{}","{}","[]","[]",1.0,"needs_review","LLM","{}",server.now(),server.now()),
            )
            record_row = db.execute("SELECT * FROM records WHERE id=?", (record_id,)).fetchone()
        reviewed = server.record_item(record_row, with_raw=False)
        self.assertEqual(reviewed["source_group_id"], "group-engineering")
        self.assertEqual(reviewed["source_group_label"], "Engineering Jobs")

    def test_collector_archive_and_import_tuple_preserve_group_snapshot(self):
        with tempfile.TemporaryDirectory(prefix="agent-shadi-source-groups-archive-") as temp:
            base = Path(temp)
            output = base / "outputs"
            output.mkdir()
            original_base = collector_runner.BASE
            original_output = collector_runner.OUTPUT_DIR
            try:
                collector_runner.BASE = base
                collector_runner.OUTPUT_DIR = output
                day_folder = output / "1405.09.09"
                day_folder.mkdir(parents=True)
                archived = day_folder / "telegram_engineering_feed_all_records.jsonl"
                archived.write_text("\n".join([
                    json.dumps({"text":"Older saved engineering post","date":"14050909","source":"telegram:engineering_feed","platform":"telegram","channel":"engineering_feed","source_group_id":"group-old","source_group_label":"Old Group"}, ensure_ascii=False),
                    json.dumps({"text":"Legacy pre-metadata post","date":"14050909","source":"telegram:engineering_feed","platform":"telegram","channel":"engineering_feed"}, ensure_ascii=False),
                ]) + "\n", encoding="utf-8")
                raw = output / "telegram_engineering_feed_all_records.jsonl"
                raw.write_text(json.dumps({
                    "text": "Senior Python engineer wanted",
                    "date": "14050909",
                    "source": "telegram:engineering_feed",
                    "platform": "telegram",
                    "channel": "engineering_feed",
                }, ensure_ascii=False) + "\n", encoding="utf-8")
                manifest = collector_runner.combine_for_day({
                    "workflow_profile": "custom",
                    "telegram_channels": [{"username": "engineering_feed", "source_group_id": "engineering"}],
                    "rubika_channels": [],
                    "source_groups": [{"id": "engineering", "label": "Engineering Jobs"}],
                }, "1405.09.09", expected_platforms=("telegram",))
                detail = manifest["outputs"]["all"]
                records_path = base / detail["records_file"]
                records = [json.loads(line) for line in records_path.read_text(encoding="utf-8").splitlines()]
                by_text = {record["text"]: record for record in records}
                self.assertEqual(by_text["Senior Python engineer wanted"]["source_group_id"], "engineering")
                self.assertEqual(by_text["Senior Python engineer wanted"]["source_group_label"], "Engineering Jobs")
                self.assertEqual(by_text["Older saved engineering post"]["source_group_label"], "Old Group")
                self.assertIsNone(by_text["Legacy pre-metadata post"].get("source_group_id"))
                imported = list(collector_runner.read_combined_messages(base, detail, "1405.09.09"))
                current = next(item for item in imported if item[0] == "Senior Python engineer wanted")
                self.assertEqual(len(current), 7)
                self.assertEqual(current[5:], ("engineering", "Engineering Jobs"))
            finally:
                collector_runner.BASE = original_base
                collector_runner.OUTPUT_DIR = original_output


if __name__ == "__main__":
    unittest.main()

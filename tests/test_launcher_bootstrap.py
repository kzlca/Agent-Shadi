from pathlib import Path
import os
import tempfile
import unittest

from scripts.bootstrap import requirements_digest, venv_python


ROOT = Path(__file__).resolve().parents[1]


class LauncherBootstrapTests(unittest.TestCase):
    def test_venv_python_path_is_platform_specific(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            base = Path(temp_dir)
            self.assertEqual(
                venv_python(base, platform="win32"),
                base / "Scripts" / "python.exe",
            )
            self.assertEqual(
                venv_python(base, platform="linux"),
                base / "bin" / "python",
            )

    def test_requirements_fingerprint_changes_when_file_changes(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            requirements = Path(temp_dir) / "requirements.txt"
            requirements.write_text("fastapi>=0.115\n", encoding="utf-8")
            first_hash = requirements_digest(requirements)
            requirements.write_text("fastapi>=0.116\n", encoding="utf-8")
            second_hash = requirements_digest(requirements)
            self.assertNotEqual(first_hash, second_hash)

    def test_shared_bootstrap_exists_and_uses_requirements_fingerprint(self):
        bootstrap = ROOT / "scripts" / "bootstrap.py"
        self.assertTrue(bootstrap.is_file())
        source = bootstrap.read_text(encoding="utf-8")
        self.assertIn("requirements_digest", source)
        self.assertIn("requirements.txt", source)
        self.assertIn("python", source)
        self.assertIn("3, 10", source)
        self.assertIn("pip", source)

    def test_linux_launcher_runs_setup_before_starting_server(self):
        launcher = (ROOT / "run.sh").read_text(encoding="utf-8")
        self.assertIn("./setup.sh", launcher)
        self.assertIn(".venv/bin/python", launcher)
        self.assertLess(launcher.index("./setup.sh"), launcher.index("uvicorn"))

    def test_linux_macos_setup_wrapper_calls_shared_bootstrap(self):
        setup = (ROOT / "setup.sh").read_text(encoding="utf-8")
        self.assertIn("scripts/bootstrap.py", setup)
        self.assertIn("3, 10", setup)

    def test_windows_launcher_calls_setup_and_uses_venv_python(self):
        launcher = (ROOT / "run_windows.bat").read_text(encoding="utf-8")
        self.assertIn("setup_windows.bat", launcher)
        self.assertIn(".venv\\Scripts\\python.exe", launcher)
        self.assertIn("--no-pause", launcher)
        self.assertNotIn("Run setup_windows.bat once, then launch again", launcher)

    def test_windows_setup_calls_shared_bootstrap_and_handles_no_pause(self):
        setup = ROOT / "setup_windows.bat"
        self.assertTrue(setup.is_file())
        source = setup.read_text(encoding="utf-8")
        self.assertIn("scripts\\bootstrap.py", source)
        self.assertIn("--no-pause", source)
        self.assertIn("--force", source)

    def test_macos_launcher_delegates_to_unix_launcher(self):
        launcher = (ROOT / "run_macos.command").read_text(encoding="utf-8")
        self.assertIn("exec ./run.sh", launcher)

    def test_platform_bootstrap_ci_covers_all_three_operating_systems(self):
        workflow = (ROOT / ".github" / "workflows" / "platform-bootstrap.yml").read_text(encoding="utf-8")
        for runner in ("ubuntu-latest", "macos-latest", "windows-latest"):
            self.assertIn(runner, workflow)

    def test_unix_launchers_retain_executable_mode(self):
        if os.name == "nt":
            self.skipTest("Windows does not expose POSIX executable mode bits")
        for name in ("run.sh", "setup.sh", "run_macos.command"):
            mode = (ROOT / name).stat().st_mode
            self.assertTrue(mode & 0o111, f"{name} must be executable in a source checkout")


if __name__ == "__main__":
    unittest.main()

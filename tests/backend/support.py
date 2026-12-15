import asyncio
import sys
import tempfile
import types
import unittest
from pathlib import Path


# Provide a lightweight mock `decky` module before importing main
_temp_root = tempfile.TemporaryDirectory()
_mock_decky = types.ModuleType("decky")
_mock_decky.DECKY_PLUGIN_SETTINGS_DIR = str(Path(_temp_root.name) / "settings")
_mock_decky.DECKY_PLUGIN_RUNTIME_DIR = str(Path(_temp_root.name) / "runtime")


class _Logger:
    def info(self, msg):
        pass

    def warning(self, msg):
        pass

    def error(self, msg):
        pass


_mock_decky.logger = _Logger()
sys.modules["decky"] = _mock_decky

PROJECT_ROOT = Path(__file__).resolve().parents[2]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

import main  # noqa: E402


class PluginTestCase(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        _mock_decky.DECKY_PLUGIN_SETTINGS_DIR = str(Path(self.tmpdir.name) / "settings")
        _mock_decky.DECKY_PLUGIN_RUNTIME_DIR = str(Path(self.tmpdir.name) / "runtime")
        self.plugin = main.Plugin()

    def tearDown(self):
        asyncio.run(self.plugin._unload())
        self.tmpdir.cleanup()

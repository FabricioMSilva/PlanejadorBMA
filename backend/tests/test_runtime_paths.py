import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from unittest.mock import Mock

from utils.runtime_paths import data_root, resource_root, uploads_dir


class RuntimePathTests(unittest.TestCase):
    def test_edge_is_default_browser_in_development_and_desktop(self):
        from services.BMAService import BMAService

        for desktop in ("", "1"):
            with patch.dict(os.environ, {"BMA_DESKTOP": desktop}, clear=True):
                self.assertEqual(BMAService._selected_browser(), "edge")

    def test_development_keeps_repository_paths(self):
        with patch.dict(os.environ, {"BMA_DATA_DIR": ""}):
            self.assertEqual(resource_root(), Path(__file__).resolve().parents[2])
            self.assertEqual(data_root(), resource_root())
            self.assertEqual(uploads_dir(), resource_root() / "backend" / "uploads")

    def test_installed_data_is_separate_from_bundle(self):
        with tempfile.TemporaryDirectory() as temporary:
            bundle = Path(temporary) / "readonly-bundle"
            data = Path(temporary) / "user-data"
            with patch.object(sys, "_MEIPASS", str(bundle), create=True), \
                 patch.dict(os.environ, {"BMA_DATA_DIR": str(data)}):
                self.assertEqual(resource_root(), bundle)
                self.assertEqual(data_root(), data)
                self.assertEqual(uploads_dir(), data / "backend" / "uploads")

    def test_installed_edge_uses_bundled_driver_and_fresh_user_profile(self):
        from services.BMAService import BMAService

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            edge = root / "msedge.exe"
            driver = root / "msedgedriver.exe"
            edge.touch()
            driver.touch()
            profile = root / "EdgeProfile"
            environment = {"BMA_DESKTOP": "1", "BMA_EDGE_BINARY": str(edge),
                           "BMA_EDGEDRIVER": str(driver), "BMA_EDGE_PROFILE": str(profile)}
            with patch.dict(os.environ, environment), \
                 patch("services.BMAService._InstalledEdge") as browser, \
                 patch("services.BMAService._installed_profile_lock", Mock()) as lock:
                BMAService()._create_browser(headless=True)
                options = browser.call_args.kwargs["options"]
                self.assertEqual(options.binary_location, str(edge))
                self.assertIn(f"--user-data-dir={profile}", options.arguments)
                self.assertNotIn("--headless=new", options.arguments)
                self.assertTrue(any(argument.startswith("--auth-server-allowlist=") for argument in options.arguments))
                self.assertEqual(browser.call_args.kwargs["service"].path, str(driver))
                lock.acquire.assert_called_once_with(blocking=False)
                self.assertFalse((profile / "Default" / "Cookies").exists())

    def test_installed_edge_never_falls_back_to_downloads(self):
        from services.BMAService import BMAService, BMAConfigurationError

        with tempfile.TemporaryDirectory() as temporary, \
             patch.dict(os.environ, {"BMA_DESKTOP": "1", "BMA_EDGE_BINARY": "",
                                     "BMA_EDGEDRIVER": "", "BMA_EDGE_PROFILE": temporary}), \
             patch("services.BMAService.webdriver.Edge") as browser:
            with self.assertRaises(BMAConfigurationError):
                BMAService()._create_browser()
            browser.assert_not_called()

    def test_development_edge_uses_an_isolated_profile_and_auth_allowlist(self):
        from services.BMAService import BMAService

        with tempfile.TemporaryDirectory() as temporary:
            profile = Path(temporary) / "edge-profile"
            with patch.dict(os.environ, {
                "BMA_DESKTOP": "", "BMA_BROWSER": "edge", "BMA_EDGE_PROFILE": str(profile),
                "BMA_EDGE_BINARY": "",
            }), patch("services.BMAService.webdriver.Edge") as browser:
                BMAService()._create_browser(headless=True)

            options = browser.call_args.kwargs["options"]
            self.assertTrue(profile.is_dir())
            self.assertIn(f"--user-data-dir={profile}", options.arguments)
            self.assertNotIn("--headless=new", options.arguments)
            self.assertTrue(any(argument.startswith("--auth-server-allowlist=") for argument in options.arguments))
            self.assertTrue(any(
                argument.startswith("--auth-negotiate-delegate-allowlist=") for argument in options.arguments
            ))

    def test_closed_installed_edge_does_not_permanently_lock_the_profile(self):
        from services.BMAService import BMAService

        with tempfile.TemporaryDirectory() as temporary:
            edge = Path(temporary) / "msedge.exe"
            driver = Path(temporary) / "msedgedriver.exe"
            edge.touch()
            driver.touch()
            previous = Mock(window_handles=[])
            with patch.dict(os.environ, {"BMA_DESKTOP": "1", "BMA_EDGE_BINARY": str(edge),
                                         "BMA_EDGEDRIVER": str(driver), "BMA_EDGE_PROFILE": temporary}), \
                 patch("services.BMAService._InstalledEdge") as browser, \
                 patch("services.BMAService._installed_profile_lock") as lock:
                browser.active = previous
                lock.acquire.side_effect = [False, True]
                BMAService()._create_browser()
                previous.quit.assert_called_once_with()
                browser.assert_called_once()


if __name__ == "__main__":
    unittest.main()
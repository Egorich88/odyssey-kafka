"""Проверки формирования Compose-команд без Docker и сетевых операций."""
from pathlib import Path
import unittest
from https_setup import ROOT, compose_command


class ComposeCommandTests(unittest.TestCase):
    def test_default(self):
        self.assertEqual(compose_command("odyssey"),
                         ["docker", "compose", "-p", "odyssey", "-f", str(ROOT / "docker-compose.yml")])

    def test_multiple_files_preserve_order_and_spaces(self):
        files = ["docker-compose.yml", "my config/override.yml", "compose.jmx.yml"]
        self.assertEqual(compose_command("existing", files),
                         ["docker", "compose", "-p", "existing"] +
                         [arg for path in files for arg in ("-f", str(Path(path).resolve()))])

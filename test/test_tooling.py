"""Exercise the real Qt CLI boundary where Windows newline conversion occurs."""

import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_qml_format_check_is_nonwriting_and_supports_spaces() -> None:
    cache = ROOT / ".cache"
    cache.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="format with spaces ", dir=cache) as directory:
        source = Path(directory) / "Probe.qml"
        source.write_bytes(b"import QtQuick\nItem {width:1;height:2}\n")
        original = source.read_bytes()

        def invoke(task: str) -> subprocess.CompletedProcess[bytes]:
            return subprocess.run(
                [sys.executable, str(ROOT / "scripts" / "dx.py"), "qml", task, str(source)],
                cwd=ROOT,
                capture_output=True,
                check=False,
            )

        assert invoke("format:check").returncode == 1
        assert source.read_bytes() == original
        formatted = invoke("format")
        assert formatted.returncode == 0, formatted.stderr
        assert source.read_bytes() != original
        assert b"\r" not in source.read_bytes()
        assert invoke("format:check").returncode == 0

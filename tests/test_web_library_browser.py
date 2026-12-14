import os
import socket
import subprocess
import tempfile
import threading
import time
import uuid
from pathlib import Path

import pytest
from test_web_library import seed

from idlix_downloader.web.app import create_app
from idlix_downloader.web.config import WebConfig

uvicorn = pytest.importorskip("uvicorn")


@pytest.mark.skipif(
    os.environ.get("IDLIXPORT_BROWSER_TESTS") != "1", reason="Optional Chrome/CDP acceptance"
)
def test_library_navigation_accessibility_and_large_history(tmp_path):
    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]
    app = create_app(WebConfig(tmp_path / "data", port=port))
    server = uvicorn.Server(
        uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning", access_log=False)
    )
    thread = threading.Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
    thread.start()
    try:
        deadline = time.monotonic() + 10
        while not server.started:
            assert thread.is_alive() and time.monotonic() < deadline
            time.sleep(0.05)
        repo = app.state.repository
        seed(repo)
        seed(repo, 1, state="failed")
        seed(repo, 20, state="failed", batch_id=uuid.uuid4().hex)
        paused = seed(repo, 1, state="paused")[0]
        running = seed(repo, 1, state="running")[0]
        with repo.connection() as db:
            db.execute(
                "UPDATE jobs SET payload=?,phase='downloading' WHERE id=?",
                ('{"title":"Synthetic running fixture"}', running),
            )
            db.execute(
                "UPDATE jobs SET payload=? WHERE id=?",
                ('{"title":"Synthetic paused fixture"}', paused),
            )
        result = subprocess.run(
            [
                "node",
                str(Path(__file__).parent / "browser/library-flow.mjs"),
                f"http://127.0.0.1:{port}",
                str(Path(tempfile.gettempdir()) / "idlixport-browser-artifacts"),
            ],
            capture_output=True,
            text=True,
            timeout=120,
        )
        assert result.returncode == 0, result.stdout + result.stderr
        assert '"library_flow":"passed"' in result.stdout
    finally:
        server.should_exit = True
        thread.join(timeout=15)
        listener.close()
        assert not thread.is_alive()

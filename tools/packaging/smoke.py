"""Verify a built executable, its worker protocol, FFmpeg, and the web assets."""

import argparse
import json
import os
import re
import signal
import socket
import sqlite3
import subprocess
import tempfile
import time
import uuid
from contextlib import closing
from pathlib import Path
from urllib.error import URLError
from urllib.request import ProxyHandler, build_opener


def smoke(executable, root, *, wheel=False):
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    opener = build_opener(ProxyHandler({}))

    def fetch(path):
        with opener.open(base + path, timeout=2) as response:
            return response.read()

    location = root / "data"
    command = [str(executable), "web", "--port", str(port), "--data-dir", str(location)]
    env = dict(os.environ)
    env.pop("PYTHONPATH", None)
    flags = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
    with (root / "server.log").open("w+") as log:
        server = subprocess.Popen(
            command,
            cwd=root,
            env=env,
            stdout=log,
            stderr=log,
            creationflags=flags,
        )
        try:
            deadline = time.monotonic() + 30
            while True:
                try:
                    assert json.loads(fetch("/health/ready"))["status"] == "ready"
                    break
                except (URLError, TimeoutError):
                    if server.poll() is not None or time.monotonic() >= deadline:
                        log.seek(0)
                        raise RuntimeError(f"Bundle did not become ready.\n{log.read()}") from None
                    time.sleep(0.2)

            markup = fetch("/").decode()
            for asset in ("app.js", "library.js", "app.css", "onboarding.js", "onboarding.css"):
                path = re.search(r'="/static/' + re.escape(asset) + r'\?v=[a-f0-9]+"', markup)
                assert path and fetch(path[0][2:-1]), f"Missing web asset: {asset}"
            assert json.loads(fetch("/api/onboarding"))["status"] in {"unseen", "started"}
            database = location / "jobs.sqlite3"
            with closing(sqlite3.connect(database)) as db, db:
                assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
                ident = uuid.uuid4().hex
                now = time.time()
                db.execute(
                    "INSERT INTO jobs(id,kind,payload,state,created,updated) "
                    "VALUES(?,'inspect',?,'queued',?,?)",
                    (ident, json.dumps({"url": "file:///synthetic.txt"}), now, now),
                )
            deadline = time.monotonic() + 15
            while time.monotonic() < deadline:
                result = json.loads(fetch(f"/api/jobs/{ident}"))
                if result["state"] == "failed":
                    assert result["error"]["code"] == "NETWORK_BLOCKED", result["error"]
                    break
                time.sleep(0.2)
            else:
                raise RuntimeError("The server did not dispatch the media worker.")

        finally:
            if server.poll() is None:
                server.send_signal(signal.CTRL_BREAK_EVENT if os.name == "nt" else signal.SIGINT)
            try:
                server.wait(timeout=12)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait()

    doctor = subprocess.check_output([str(executable), "doctor"], cwd=root, env=env, text=True)
    ffmpeg = Path(
        next(line.partition(": ")[2] for line in doctor.splitlines() if line.startswith("FFmpeg: "))
    )
    assert ffmpeg.is_absolute() and ffmpeg.is_file()
    if not wheel:
        bundle = executable.parents[2] if executable.parent.name == "MacOS" else executable.parent
        assert ffmpeg.resolve().is_relative_to(bundle)
    media = root / "sample.mp4"
    subprocess.run(
        [
            str(ffmpeg),
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=size=32x32:rate=10",
            "-t",
            "1",
            "-c:v",
            "mpeg4",
            str(media),
        ],
        check=True,
        timeout=15,
        cwd=root,
    )
    assert media.stat().st_size > 0

    for worker, config, exit_code, error_field in (
        (
            "--internal-media-worker",
            {
                "worker_lock": str(root / "worker.lock"),
                "kind": "inspect",
                "payload": {"url": "file:///synthetic.txt"},
            },
            1,
            "NETWORK_BLOCKED",
        ),
        ("--internal-browser-worker", {"payload": {}}, 0, "SOURCE_UNAVAILABLE"),
    ):
        if wheel:
            module = "browser_worker" if worker == "--internal-browser-worker" else "worker"
            child = [
                str(executable.with_name("python.exe" if os.name == "nt" else "python")),
                "-m",
                f"idlix_downloader.web.{module}",
            ]
        else:
            child = [str(executable), worker]
        response = subprocess.run(
            child,
            input=json.dumps(dict(config, parent_pid=os.getpid())) + "\n",
            capture_output=True,
            text=True,
            timeout=15,
            cwd=root,
            env=env,
        )
        assert response.returncode == exit_code, response.stderr
        assert json.loads(response.stdout)["code"] == error_field, response.stdout


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("executable", type=Path)
    parser.add_argument("--wheel", action="store_true")
    args = parser.parse_args()
    executable = args.executable.resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="idlixport-smoke-") as folder:
        smoke(executable, Path(folder).resolve(), wheel=args.wheel)
    print("Package smoke test passed.")

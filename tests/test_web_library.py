import json
import time
import uuid

import pytest
from test_web_api import client as client

from idlix_downloader.web.repository import Repository


def seed(repository, count=105, *, state="completed", batch_id=None):
    ids = [uuid.uuid4().hex for _ in range(count)]
    started = time.time() - 1000
    with repository.connection() as db:
        if batch_id:
            db.execute("INSERT INTO batches VALUES(?,?)", (batch_id, started))
        for number, ident in enumerate(ids):
            payload = {
                "title": f"Synthetic film {number:03}",
                "url": "https://fixture.example/PRIVATE",
            }
            if batch_id:
                payload["batch_id"] = batch_id
            db.execute(
                "INSERT INTO jobs(id,kind,payload,state,created,updated,result) "
                "VALUES(?,'download',?,?,?,?,?)",
                (
                    ident,
                    json.dumps(payload),
                    state,
                    started + number,
                    started + number,
                    json.dumps({"title": payload["title"]}),
                ),
            )
            if batch_id:
                db.execute(
                    "INSERT INTO batch_items VALUES(?,?,?,?)", (batch_id, number, ident, ident)
                )
    return ids


def test_all_pages_search_and_filters_cover_entire_library(tmp_path):
    repo = Repository(tmp_path)
    ids = seed(repo)
    found, snapshot = [], None
    for offset in range(0, 105, 10):
        items, total, actual, snapshot = repo.library_page("history", offset, snapshot=snapshot)
        assert total == 105 and actual == offset and len(items) <= 10
        found.extend(item["ids"][0] for item in items)
    assert len(found) == len(set(found)) == 105
    assert set(found) == set(ids)
    matches, total, *_ = repo.library_page("history", query="SYNTHETIC FILM 000")
    assert total == 1 and matches[0]["ids"] == [ids[0]]
    assert repo.library_page("history", query="%_")[1] == 0
    assert repo.library_page("history", status="failed")[1] == 0


def test_latest_attempt_controls_membership_and_old_attempts_remain(tmp_path):
    repo = Repository(tmp_path)
    root = seed(repo, 1, state="failed")[0]
    assert repo.library_page("downloads")[1] == 1
    retry = repo.retry(root)
    assert repo.library_page("history", status="failed")[1] == 0
    assert repo.library_page("downloads")[0][0]["ids"] == [retry]
    assert repo.claim("download")["id"] == retry
    repo.finish(retry, "completed", result={"title": "Synthetic film 000"})
    assert repo.library_page("downloads")[1] == 0
    assert repo.library_page("history")[0][0]["ids"] == [retry]
    assert repo.attempt_ids(root) == repo.attempt_ids(retry) == [retry, root]
    assert repo.get(root)["state"] == "failed"


def test_snapshot_excludes_new_results_and_new_attempts(tmp_path):
    repo = Repository(tmp_path)
    original = seed(repo, 12, state="failed")
    _, total, _, snapshot = repo.library_page("history")
    retry = repo.retry(original[-1])
    assert repo.claim("download")["id"] == retry
    repo.finish(retry, "completed", result={"title": "Synthetic replacement"})
    added = seed(repo, 2)
    with repo.connection() as db:
        db.execute(
            "UPDATE jobs SET created=?,updated=? WHERE id IN (?,?)",
            (time.time(), time.time(), *added),
        )
    items, frozen_total, *_ = repo.library_page("history", snapshot=snapshot)
    assert frozen_total == total == 12
    assert original[-1] in {item["ids"][0] for item in items}
    assert repo.library_page("history")[1] == 14


def test_grouped_batch_and_out_of_range_page_clamp(tmp_path):
    repo = Repository(tmp_path)
    batch = uuid.uuid4().hex
    ids = seed(repo, 20, state="failed", batch_id=batch)
    items, total, offset, _ = repo.library_page("downloads", offset=50)
    assert total == 1 and offset == 0
    assert items[0]["batch_id"] == batch and set(items[0]["ids"]) == set(ids)
    with repo.connection() as db:
        db.execute("UPDATE jobs SET state='completed'")
    assert repo.library_page("downloads", offset=50)[1:3] == (0, 0)


def test_library_api_is_bounded_filtered_and_redacted(client):
    ids = seed(client.app.state.repository)
    response = client.get("/api/library?view=history&q=film%20000")
    assert response.status_code == 200
    data = response.json()
    assert data["total"] == 1 and data["items"][0]["job"]["id"] == ids[0]
    assert "PRIVATE" not in response.text and "fixture.example" not in response.text
    exact = client.get(f"/api/library?view=history&job_id={ids[0]}").json()
    assert exact["total"] == 1 and exact["items"][0]["job"]["id"] == ids[0]
    assert client.get("/api/library?limit=11").status_code == 422
    assert client.get("/api/library?status=invalid").status_code == 422
    attempts = client.get(f"/api/jobs/{ids[0]}/attempts")
    assert attempts.status_code == 200 and len(attempts.json()["jobs"]) == 1
    assert "PRIVATE" not in attempts.text
    assert client.get("/api/library?view=history&snapshot=nan").status_code == 422


def test_attempts_reject_inspection_and_unknown_ids(tmp_path):
    repo = Repository(tmp_path)
    inspection = repo.enqueue("inspect", {"url": "https://fixture.example"})
    with pytest.raises(KeyError):
        repo.attempt_ids(inspection)
    with pytest.raises(KeyError):
        repo.attempt_ids("0" * 32)

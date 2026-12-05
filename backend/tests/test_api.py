from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

TOKEN_A, TOKEN_B = "token-a", "token-b"


@pytest.fixture
def client(tmp_path) -> Iterator[TestClient]:
    settings = Settings(
        database_url=f"sqlite:///{tmp_path / 'test.db'}",
        api_tokens=f"{TOKEN_A}:alice,{TOKEN_B}:bob",
    )
    with TestClient(create_app(settings)) as c:
        yield c


def auth(token: str = TOKEN_A) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def word(w: str, updated: str, id_: str | None = None, meaning: str = "m", deleted: str | None = None) -> dict:
    return {
        "id": id_ or f"id-{w}-{updated}",
        "word": w,
        "meaning": meaning,
        "created_at": "2026-01-01T00:00:00.000Z",
        "updated_at": updated,
        "deleted_at": deleted,
    }


def test_health_is_public(client: TestClient) -> None:
    assert client.get("/health").json() == {"status": "ok"}


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer nope"}])
def test_auth_required(client: TestClient, headers: dict) -> None:
    assert client.post("/api/v1/sync", json={}, headers=headers).status_code == 401
    assert client.get("/api/v1/vocab", headers=headers).status_code == 401


def test_refuses_to_start_without_tokens(tmp_path) -> None:
    app = create_app(Settings(database_url=f"sqlite:///{tmp_path / 'x.db'}", api_tokens=""))
    with pytest.raises(RuntimeError, match="No API tokens"):
        with TestClient(app):
            pass


def test_cors_allows_extensions_only(client: TestClient) -> None:
    ok = client.get("/health", headers={"Origin": "chrome-extension://abcdefghijklmnop"})
    assert ok.headers.get("access-control-allow-origin") == "chrome-extension://abcdefghijklmnop"
    evil = client.get("/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in evil.headers


def test_sync_roundtrip_and_cursor(client: TestClient) -> None:
    r = client.post("/api/v1/sync", headers=auth(),
                    json={"cursor": None, "changes": [word("Alpha", "2026-02-01T00:00:00.000Z")]})
    assert r.status_code == 200, r.text
    body = r.json()
    assert [c["word"] for c in body["changes"]] == ["alpha"]  # normalised
    cursor = body["cursor"]

    # Nothing new since cursor
    r2 = client.post("/api/v1/sync", headers=auth(), json={"cursor": cursor, "changes": []}).json()
    assert r2["changes"] == [] and r2["cursor"] == cursor and r2["has_more"] is False


def test_last_write_wins_and_server_id_kept(client: TestClient) -> None:
    client.post("/api/v1/sync", headers=auth(), json={"changes": [word("beta", "2026-02-02T00:00:00.000Z", "dev1")]})
    # Older write from another device loses
    stale = client.post("/api/v1/sync", headers=auth(),
                        json={"changes": [word("beta", "2026-01-01T00:00:00.000Z", "dev2", "old")]}).json()
    assert stale["changes"][0]["meaning"] == "m"
    # Newer write wins, but the row keeps the first id so devices converge
    fresh = client.post("/api/v1/sync", headers=auth(),
                        json={"changes": [word("beta", "2026-03-01T00:00:00.000Z", "dev2", "new")]}).json()
    row = fresh["changes"][0]
    assert row["meaning"] == "new" and row["id"] == "dev1"


def test_tombstones_hidden_from_list_but_synced(client: TestClient) -> None:
    client.post("/api/v1/sync", headers=auth(), json={"changes": [
        word("gamma", "2026-02-01T00:00:00.000Z"),
        word("delta", "2026-02-01T00:00:00.000Z", deleted="2026-02-01T00:00:00.000Z"),
    ]})
    listed = client.get("/api/v1/vocab", headers=auth()).json()
    assert [w["word"] for w in listed] == ["gamma"]
    pulled = client.post("/api/v1/sync", headers=auth(), json={"cursor": 0}).json()
    assert {w["word"] for w in pulled["changes"]} == {"gamma", "delta"}


def test_users_are_isolated(client: TestClient) -> None:
    client.post("/api/v1/sync", headers=auth(TOKEN_A), json={"changes": [word("secret", "2026-02-01T00:00:00.000Z")]})
    assert client.get("/api/v1/vocab", headers=auth(TOKEN_B)).json() == []
    assert client.post("/api/v1/sync", headers=auth(TOKEN_B), json={"cursor": 0}).json()["changes"] == []


def test_pull_pagination(client: TestClient, monkeypatch) -> None:
    import app.routers.sync as sync_mod

    monkeypatch.setattr(sync_mod, "MAX_PULL_PER_RESPONSE", 2)
    client.post("/api/v1/sync", headers=auth(), json={"changes": [
        word(f"w{i}", "2026-02-01T00:00:00.000Z") for i in range(5)
    ]})
    seen, cursor, pages = [], 0, 0
    while True:
        page = client.post("/api/v1/sync", headers=auth(), json={"cursor": cursor}).json()
        seen += [w["word"] for w in page["changes"]]
        cursor, pages = page["cursor"], pages + 1
        if not page["has_more"]:
            break
    assert sorted(seen) == [f"w{i}" for i in range(5)] and pages == 3


def test_rejects_bad_payloads(client: TestClient) -> None:
    bad_ts = word("x", "not-a-date")
    assert client.post("/api/v1/sync", headers=auth(), json={"changes": [bad_ts]}).status_code == 422
    too_many = [word(f"x{i}", "2026-02-01T00:00:00.000Z") for i in range(501)]
    assert client.post("/api/v1/sync", headers=auth(), json={"changes": too_many}).status_code == 422


@pytest.mark.parametrize("fmt,needle", [("md", "## eps"), ("csv", "'=cmd"), ("json", '"word": "eps"')])
def test_export_formats(client: TestClient, fmt: str, needle: str) -> None:
    client.post("/api/v1/sync", headers=auth(), json={"changes": [
        word("eps", "2026-02-01T00:00:00.000Z", meaning="=cmd")
    ]})
    r = client.get(f"/api/v1/vocab/export?format={fmt}", headers=auth())
    assert r.status_code == 200, r.text  # v1 returned 500 here
    assert needle in r.text


def test_define_validates_input(client: TestClient) -> None:
    assert client.get("/api/v1/define/12345", headers=auth()).status_code == 400

from types import SimpleNamespace
from urllib.error import URLError

import pytest
from yt_dlp import YoutubeDL
from yt_dlp.networking.exceptions import HTTPError, TransportError
from yt_dlp.utils import ExtractorError

from idlix_downloader.extractor import IdlixIE
from idlix_downloader.web.errors import AppError
from idlix_downloader.web.inspection import WebIdlixIE

PAGE = "https://z2.idlixku.com/movie/synthetic-film-2022"


def fixture_adapter(monkeypatch, *, limit=720, gate=True):
    adapter = IdlixIE(YoutubeDL({"quiet": True}))
    calls = []
    sleeps = []

    def api(endpoint, video_id, page_url, *, body=None):
        calls.append((endpoint, body))
        if "/api/movies/" in endpoint:
            return {"id": "synthetic-id", "title": "Synthetic Film", "hasVideo": True}
        if "/play-info/" in endpoint and gate:
            return {
                "kind": "gate",
                "serverNow": 1000,
                "unlockAt": 16000,
                "gateToken": "fixture-gate",
            }
        if endpoint.endswith("/api/play"):
            return {
                "code": "ok",
                "url": "https://cdn.example/master.m3u8?t=fixture-token&pm=b",
                "subtitles": [
                    {"lang": "id", "label": "Indonesian", "path": "https://cdn.example/sub.vtt"},
                ],
            }
        return {
            "kind": "pentos",
            "claim": "fixture-claim",
            "viewerTier": "guest",
            "maxHeight": limit,
            "redeemUrl": "https://player.majorplay.net/api/play",
        }

    monkeypatch.setattr(adapter, "_api", api)
    monkeypatch.setattr(adapter, "_sleep", lambda delay, *args, **kwargs: sleeps.append(delay))
    monkeypatch.setattr(
        adapter,
        "_extract_m3u8_formats_and_subtitles",
        lambda *args, **kwargs: (
            [
                {"format_id": "360p", "url": "https://cdn.example/360.m3u8"},
                {"format_id": "720p", "url": "https://cdn.example/720.m3u8"},
                {"format_id": "1080p", "url": "https://cdn.example/1080.m3u8"},
            ],
            {},
        ),
    )
    return adapter, calls, sleeps


def test_next_session_waits_normally_and_respects_entitlement(monkeypatch):
    adapter, calls, sleeps = fixture_adapter(monkeypatch)
    result = adapter._extract_next_movie(PAGE, "synthetic-film-2022")
    assert sleeps == [15.5]
    assert [item["height"] for item in result["formats"]] == [360, 720]
    assert result["session_max_height"] == 720
    assert result["session_viewer_tier"] == "guest"
    assert result["formats"][0]["url"].endswith("?t=fixture-token&pm=b")
    assert result["formats"][0]["extra_param_to_segment_url"] == "t=fixture-token&pm=b"
    assert result["subtitles"]["id"][0]["url"] == "https://cdn.example/sub.vtt"
    assert calls[2][1] == {"gateToken": "fixture-gate"}
    assert calls[3][1] == {"claim": "fixture-claim", "mode": "browser"}


def test_entitled_session_allows_1080(monkeypatch):
    adapter, _, sleeps = fixture_adapter(monkeypatch, limit=1080, gate=False)
    result = adapter._extract_next_movie(PAGE, "synthetic-film-2022")
    assert max(item["height"] for item in result["formats"]) == 1080
    assert sleeps == []


def test_native_adapter_recognizes_next_movie_page(monkeypatch):
    adapter, _, _ = fixture_adapter(monkeypatch)
    monkeypatch.setattr(
        adapter, "_download_webpage", lambda *args: '<script src="/_next/static/x.js">'
    )
    result = adapter._real_extract(PAGE)
    assert result["title"] == "Synthetic Film"


def test_guest_movie_uses_the_verified_redirect_origin(monkeypatch):
    adapter = WebIdlixIE(YoutubeDL({"quiet": True}))
    legacy = "https://z3.idlixku.com/movie/fixture"
    current = "https://z4.idlixku.com/movie/fixture"
    calls = []
    monkeypatch.setattr(
        adapter,
        "_download_webpage_handle",
        lambda *_args, **_kwargs: (
            '<script src="/_next/static/x.js">',
            SimpleNamespace(url=current),
        ),
    )

    def download_json(endpoint, *_args, **kwargs):
        calls.append(endpoint)
        assert kwargs["headers"]["Referer"] == current
        if "/api/movies/" in endpoint:
            return {"id": "fixture-id", "hasVideo": True}
        return {"kind": "gate", "verification": {"siteKey": "public-fixture-key"}}

    monkeypatch.setattr(adapter, "_download_json", download_json)
    with pytest.raises(ExtractorError, match="verifikasi pemutaran di browser"):
        adapter._real_extract(legacy)
    assert calls == [
        "https://z4.idlixku.com/api/movies/fixture",
        "https://z4.idlixku.com/api/watch/play-info/movie/fixture-id",
    ]


def test_account_movie_redirect_requires_a_session_on_the_new_origin(monkeypatch):
    downloader = YoutubeDL({"quiet": True})
    downloader.web_session_evidence = {}
    adapter = WebIdlixIE(downloader)
    legacy = "https://z3.idlixku.com/movie/fixture"
    current = "https://z4.idlixku.com/movie/fixture"
    monkeypatch.setattr(
        adapter,
        "_download_webpage_handle",
        lambda *_args, **_kwargs: (
            '<script src="/_next/static/x.js">',
            SimpleNamespace(url=current),
        ),
    )
    monkeypatch.setattr(
        adapter, "_download_json", lambda *_args, **_kwargs: pytest.fail("API called")
    )
    with pytest.raises(AppError, match="SESSION_EXPIRED"):
        adapter._real_extract(legacy)


@pytest.mark.parametrize(
    ("network_error", "account", "use_fallback"),
    [
        (ConnectionRefusedError, False, True),
        (ConnectionRefusedError, True, False),
        (TimeoutError, False, False),
    ],
)
def test_legacy_guest_movie_falls_back_only_when_connection_is_refused(
    monkeypatch, network_error, account, use_fallback
):
    downloader = YoutubeDL({"quiet": True})
    if account:
        downloader.web_session_evidence = {}
    adapter = WebIdlixIE(downloader)
    legacy = "https://z3.idlixku.com/movie/fixture?private=fixture#play"
    current = "https://z4.idlixku.com/movie/fixture"
    calls = []

    def download(url, *_args):
        calls.append(url)
        if url == current:
            return "movie page", SimpleNamespace(url=current)
        try:
            try:
                raise URLError(network_error())
            except URLError as error:
                raise TransportError("Fixture network error") from error
        except TransportError as error:
            raise ExtractorError("Fixture page unavailable") from error

    monkeypatch.setattr(adapter, "_download_webpage_handle", download)
    if use_fallback:
        assert adapter._download_movie_page(legacy, "fixture") == ("movie page", current)
        assert calls == [legacy, current]
    else:
        with pytest.raises(ExtractorError, match="Fixture page unavailable"):
            adapter._download_movie_page(legacy, "fixture")
        assert calls == [legacy]


def test_rejects_unknown_entitlement(monkeypatch):
    adapter, _, _ = fixture_adapter(monkeypatch, limit=None)
    with pytest.raises(ExtractorError, match="Batas resolusi"):
        adapter._extract_next_movie(PAGE, "synthetic-film-2022")


def test_api_rejection_does_not_expose_tokens(monkeypatch):
    adapter = IdlixIE(YoutubeDL({"quiet": True}))

    def rejected(*args, **kwargs):
        assert kwargs["expected_status"](401)
        return {"error": "rejected: secret-token-value"}

    monkeypatch.setattr(adapter, "_download_json", rejected)
    with pytest.raises(ExtractorError, match="API IDLIX menolak sesi") as error:
        adapter._api("https://idlix.example/api", "fixture", PAGE)
    assert "secret-token-value" not in str(error.value)


def test_bitrate_only_variants_are_probed_before_filtering(monkeypatch):
    adapter, _, _ = fixture_adapter(monkeypatch)
    monkeypatch.setattr(
        adapter,
        "_extract_m3u8_formats_and_subtitles",
        lambda *a, **k: (
            [
                {"format_id": "204", "url": "https://cdn.example/low.m3u8"},
                {"format_id": "943", "url": "https://cdn.example/high.m3u8"},
            ],
            {},
        ),
    )
    probed = []

    def probe(item, *_args):
        probed.append(item["format_id"])
        item["height"] = 360 if item["format_id"] == "204" else 720

    monkeypatch.setattr(adapter, "_probe_dimensions", probe)
    result = adapter._extract_next_movie(PAGE, "fixture")
    assert probed == ["204", "943"]
    assert [item["height"] for item in result["formats"]] == [360, 720]


def test_probe_is_bounded_and_preserves_authentication(monkeypatch):
    from types import SimpleNamespace

    adapter, _, _ = fixture_adapter(monkeypatch)
    reads = []
    requests = []

    class Response:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            pass

        def read(self, amount):
            reads.append(amount)
            return b"x" * amount

    def open_request(request):
        requests.append(request)
        return Response()

    def run(command, **kwargs):
        assert len(kwargs["input"]) == 262144
        assert kwargs["timeout"] == 15
        return SimpleNamespace(stderr=b"Stream #0:0: Video: h264, yuv420p, 1920x800 [SAR 1:1]")

    monkeypatch.setattr(
        "idlix_downloader.extractor.FFmpegPostProcessor",
        lambda *_args: SimpleNamespace(available=True, executable="ffmpeg"),
    )
    monkeypatch.setattr(adapter, "_download_webpage", lambda *a, **k: "#EXTM3U\npart.ts\n")
    monkeypatch.setattr(adapter._downloader, "urlopen", open_request)
    monkeypatch.setattr("idlix_downloader.extractor.subprocess.run", run)
    item = {
        "url": "https://cdn.example/list.m3u8?t=fixture",
        "extra_param_to_segment_url": "t=fixture",
    }
    adapter._probe_dimensions(item, "fixture", PAGE)
    assert reads == [262144]
    assert requests[0].url == "https://cdn.example/part.ts?t=fixture"
    assert requests[0].headers["Range"] == "bytes=0-262143"
    assert (item["width"], item["height"]) == (1920, 800)
    assert item["session_required_height"] == 1080


@pytest.mark.parametrize(
    "relative,target",
    [
        ("/api/watch/session/redeem", "/api/watch/session/redeem"),
        ("/watch/session/redeem", "/api/watch/session/redeem"),
        ("/watch/session/redeem?fixture=value", "/api/watch/session/redeem?fixture=value"),
    ],
)
def test_same_origin_relative_redeem_is_supported(monkeypatch, relative, target):
    from urllib.parse import urljoin

    adapter, calls, _ = fixture_adapter(monkeypatch, limit=1080, gate=False)
    original_api = adapter._api

    def api(endpoint, video_id, page_url, *, body=None):
        if endpoint == urljoin(page_url, target):
            calls.append((endpoint, body))
            return original_api(
                "https://player.majorplay.net/api/play", video_id, page_url, body=body
            )
        result = original_api(endpoint, video_id, page_url, body=body)
        if result.get("kind") == "pentos":
            result["redeemUrl"] = relative
        return result

    monkeypatch.setattr(adapter, "_api", api)
    result = adapter._extract_next_movie(PAGE, "fixture")
    assert result["session_max_height"] == 1080
    assert any(url == urljoin(PAGE, target) for url, _ in calls)


@pytest.mark.parametrize(
    "target",
    [
        "https://foreign.example/api/play",
        "https://player.majorplay.net.evil.example/api/play",
        "http://player.majorplay.net/api/play",
        "https://user:secret@player.majorplay.net/api/play",
        "https://z2.idlixku.com:8443/api/play",
    ],
)
def test_redeem_rejects_untrusted_origins_and_credentials(monkeypatch, target):
    adapter, _, _ = fixture_adapter(monkeypatch, gate=False)
    original_api = adapter._api

    def api(*args, **kwargs):
        result = original_api(*args, **kwargs)
        if result.get("kind") == "pentos":
            result["redeemUrl"] = target
        return result

    monkeypatch.setattr(adapter, "_api", api)
    with pytest.raises(ExtractorError, match="Provider sesi berubah"):
        adapter._extract_next_movie(PAGE, "fixture")


def test_browser_verification_is_reported_without_claim_attempt(monkeypatch):
    adapter, calls, sleeps = fixture_adapter(monkeypatch)
    original_api = adapter._api

    def api(*args, **kwargs):
        result = original_api(*args, **kwargs)
        if result.get("kind") == "gate":
            result["verification"] = {"siteKey": "public-fixture-key"}
        return result

    monkeypatch.setattr(adapter, "_api", api)
    with pytest.raises(ExtractorError, match="verifikasi pemutaran di browser"):
        adapter._extract_next_movie(PAGE, "fixture")
    assert not sleeps
    assert not any(endpoint.endswith("/api/watch/session/claim") for endpoint, _ in calls)


def test_playback_verification_takes_precedence_over_generic_api_error(monkeypatch):
    adapter = IdlixIE(YoutubeDL({"quiet": True}))
    calls = []

    def download_json(endpoint, *_args, **_kwargs):
        calls.append(endpoint)
        assert "/api/watch/play-info/" in endpoint
        return {"error": "fixture error", "verification": {"siteKey": "public-fixture-key"}}

    monkeypatch.setattr(adapter, "_download_json", download_json)
    with pytest.raises(ExtractorError, match="verifikasi pemutaran di browser"):
        adapter._extract_next_video(PAGE, "Synthetic Film", "fixture", "movie")
    assert len(calls) == 1


@pytest.mark.parametrize("error", [{}, {"error": "fixture error"}])
def test_claim_verification_is_reported_without_redeeming(monkeypatch, error):
    adapter = IdlixIE(YoutubeDL({"quiet": True}))
    calls = []
    sleeps = []

    def download_json(endpoint, *_args, **_kwargs):
        path = endpoint.removeprefix("https://z2.idlixku.com")
        calls.append(path)
        if path == "/api/watch/play-info/movie/fixture":
            return {"kind": "gate", "serverNow": 1000, "unlockAt": 2000, "gateToken": "fixture"}
        if path == "/api/watch/session/claim":
            return {**error, "verification": {"siteKey": "public-fixture-key"}}
        pytest.fail(f"Unexpected request: {path}")

    monkeypatch.setattr(adapter, "_download_json", download_json)
    monkeypatch.setattr(adapter, "_sleep", lambda delay, *args, **kwargs: sleeps.append(delay))
    with pytest.raises(ExtractorError, match="verifikasi pemutaran di browser"):
        adapter._extract_next_video(PAGE, "Synthetic Film", "fixture", "movie")
    assert sleeps == [1.5]
    assert calls == ["/api/watch/play-info/movie/fixture", "/api/watch/session/claim"]


def test_series_episode_uses_episode_id_and_playback_kind(monkeypatch):
    adapter = IdlixIE(YoutubeDL({"quiet": True}))
    url = "https://z3.idlixku.com/series/sample/season/2/episode/3"
    monkeypatch.setattr(
        adapter,
        "_api",
        lambda endpoint, *_: (
            {
                "season": {"episodes": [{"episodeNumber": 3, "hasVideo": True, "id": "ep-id"}]},
                "series": {"title": "Sample"},
            }
            if endpoint.endswith("/api/series/sample/season/2")
            else pytest.fail(endpoint)
        ),
    )
    monkeypatch.setattr(adapter, "_extract_next_video", lambda *args: args)
    assert adapter._real_extract(url) == (url, "Sample S2E3", "ep-id", "episode")


def test_series_catalog_lists_only_playable_episodes(monkeypatch):
    from idlix_downloader.web.engine import inspect_series, series_slug

    url = "https://z3.idlixku.com/series/sample?play=1"
    monkeypatch.setattr(
        WebIdlixIE,
        "series_catalog",
        lambda self, url, slug, season=None: (
            {"season": {"episodes": [{"episodeNumber": 1, "hasVideo": True}]}}
            if season == 2
            else {
                "title": "Sample",
                "seasons": [{"seasonNumber": 1}, {"seasonNumber": 2}],
                "defaultSeason": {
                    "seasonNumber": 1,
                    "episodes": [
                        {"episodeNumber": 1, "hasVideo": True},
                        {"episodeNumber": 2, "hasVideo": False},
                    ],
                },
            }
        ),
    )
    result = inspect_series(YoutubeDL({"quiet": True}), url, series_slug(url))
    assert result["episodes"] == [{"season": 1, "episode": 1}, {"season": 2, "episode": 1}]
    assert result["series_url"] == url.split("?")[0]
    assert result["choices"] == []


@pytest.mark.parametrize("status", [200, 400, 409, 422])
def test_source_errors_do_not_expire_the_batch(monkeypatch, status):
    from idlix_downloader.web.errors import public_error

    adapter = WebIdlixIE(YoutubeDL({"quiet": True}))

    def rejected(*args, **kwargs):
        if status != 200:
            assert kwargs["expected_status"](status)
        return {"error": "private detail"}

    monkeypatch.setattr(adapter, "_download_json", rejected)
    with pytest.raises(ExtractorError) as error:
        adapter._api("https://idlix.example/api/series/test", "fixture", PAGE)
    assert public_error(error.value, has_account_session=True)["code"] == "SOURCE_UNAVAILABLE"
    assert "private detail" not in str(error.value)


def test_episode_retries_rate_limit_once(monkeypatch):
    adapter = WebIdlixIE(YoutubeDL({"quiet": True}))
    delays = []
    response = SimpleNamespace(
        status=429, reason="Busy", headers={"Retry-After": "3"}, close=lambda: None
    )

    def download(*args, **kwargs):
        if not delays:
            raise ExtractorError("Busy", cause=HTTPError(response))
        return {"season": {}}

    monkeypatch.setattr(adapter, "_download_json", download)
    monkeypatch.setattr(adapter, "_sleep", lambda seconds, *_: delays.append(seconds))
    assert adapter.series_catalog(PAGE, "sample", 1) == {"season": {}}
    assert delays == [3]


@pytest.mark.parametrize("body, delay", [({"claim": "fixture"}, "1"), (None, "90")])
def test_rate_limit_does_not_replay_claim_or_shorten_long_wait(monkeypatch, body, delay):
    adapter = WebIdlixIE(YoutubeDL({"quiet": True}))
    response = SimpleNamespace(status=429, reason="Busy", headers={"Retry-After": delay})

    def download(*args, **kwargs):
        raise ExtractorError("Busy", cause=HTTPError(response))

    monkeypatch.setattr(adapter, "_download_json", download)
    monkeypatch.setattr(adapter, "_sleep", lambda *_: pytest.fail("unexpected retry"))
    with pytest.raises(ExtractorError, match="Busy"):
        adapter._api("https://idlix.example/api/watch/session/claim", "fixture", PAGE, body=body)

"""홍보 영상: 콘티 → 인물 카드 → 컷 → 영상·목소리. 이어 하기, 실패 시 멈춤, 한도, 실제 DB 흐름 (CLAUDE.md 1-7).
가짜 모델만 써서 키나 비용이 들지 않아요."""

import io
import os
import threading
import uuid

import psycopg
import pytest
from PIL import Image
from psycopg.types.json import Jsonb

from noriva_worker import ledger, promo
from noriva_worker.config import Config
from noriva_worker.handlers import Tools
from noriva_worker.images import ImageResult, NoImageError
from noriva_worker.llm import JSONResult, LLMResult
from noriva_worker.promo import (
    BudgetError,
    Saver,
    _plan_from,
    estimate_render,
    run_motion,
    run_promo_render,
    run_promo_shots,
    run_voice,
    voice_lines,
)
from noriva_worker.promo_media import MediaResult, PermanentMediaError
from noriva_worker.store import Store

DB = os.environ.get("TEST_DATABASE_URL", "postgres://postgres@localhost:5432/noriva")


def png() -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (30, 40), (40, 50, 60)).save(out, "PNG")
    return out.getvalue()


PLAN = {
    "title_en": "Salt Road", "title_ko": "소금 길", "tagline_en": "A Korean occult web novel", "tagline_ko": "한국 오컬트 웹소설",
    "cta_en": "Episode 1 FREE", "cta_ko": "1화 무료", "cta_voice_en": "Read it free.", "cta_voice_ko": "1화 무료로 읽어요.",
    "music": "low drums, gayageum, slow",
    "meta_en": {"title": "Salt Road", "description": "d", "hashtags": ["#webnovel", "korea"]},
    "meta_ko": {"title": "소금 길", "description": "d", "hashtags": []},
    "mood": "dark",
    "cast": [{"name": "Yeon", "look": "young woman, hanbok"}, {"name": "Dal", "look": "old ferryman"}],
    "shots": [
        {"kind": "scene", "characters": [], "prompt": "salt field at dawn", "motion": "slow push", "narration_en": "The tide brings the dead.",
         "narration_ko": "물때가 죽은 이를 데려와요.", "highlight_en": ["dead."], "highlight_ko": ["죽은"]},
        {"kind": "character", "characters": ["Yeon"], "prompt": "Yeon looks back", "motion": "hair moves", "narration_en": "She can hear them.",
         "narration_ko": "그녀는 들어요.", "highlight_en": [], "highlight_ko": []},
        {"kind": "character", "characters": ["Dal", "Yeon"], "prompt": "Dal rows", "motion": "oar", "narration_en": "He will not stop.",
         "narration_ko": "그는 멈추지 않아요.", "highlight_en": [], "highlight_ko": []},
        {"kind": "cover", "characters": [], "prompt": "camera rises", "motion": "rise", "narration_en": "Ride the salt road.",
         "narration_ko": "소금 길을 따라가요.", "highlight_en": [], "highlight_ko": []},
    ],
}


def R(cost=0.05):
    return LLMResult(text="", model="claude-opus-5-5", usage={"input_tokens": 100, "output_tokens": 50}, cost_usd=cost)


class Writer:
    def __init__(self, data=None):
        self.calls = 0
        self.data = data or PLAN

    def json(self, system, task, schema, images=None, effort=None, max_tokens=32000):
        self.calls += 1
        return JSONResult(data=self.data, result=R())


class Painter:
    def __init__(self, fail_at=(), stop_at=None):
        self.calls = []
        self.fail_at = set(fail_at)
        self.stop_at = stop_at

    def generate(self, prompt, seed=None, references=None, aspect_ratio="3:4", model=None):
        n = len(self.calls)
        if self.stop_at is not None and n == self.stop_at:
            raise RuntimeError("작업기가 꺼짐")
        self.calls.append({"prompt": prompt, "refs": len(references or [])})
        if n in self.fail_at:
            raise NoImageError("안 나옴")
        return ImageResult(data=png(), model="fal-ai/nano-banana-pro", cost_usd=0.15)


class Video:
    def __init__(self, fail=None, permanent_on=None):
        self.calls = []
        self.fail = fail or {}
        self.permanent_on = permanent_on
        self.lock = threading.Lock()

    def animate(self, image, prompt, negative=""):
        with self.lock:
            n = len(self.calls)
            self.calls.append(prompt)
        if self.permanent_on is not None and n >= self.permanent_on:
            raise PermanentMediaError("fal 크레딧 부족")
        if n in self.fail:
            raise self.fail[n]
        return MediaResult(b"mp4", "fal", "kling", {"seconds": 5}, 0.56)


class Voice:
    def __init__(self, music_error=False):
        self.lines = []
        self.music_calls = 0
        self.music_error = music_error

    def speak(self, text, lang, voice=None):
        self.lines.append((lang, text))
        self.voices = getattr(self, "voices", []) + [voice]
        toks = text.split()
        spans = [(w, i * 0.3, i * 0.3 + 0.25) for i, w in enumerate(toks)]
        return MediaResult(silent_mp3(len(toks) * 0.3 + 0.3), "elevenlabs", "tts", {"characters": len(text)}, len(text) / 1000 * 0.22,
                           {"words": [(w, a) for w, a, _ in spans], "spans": spans})

    def music(self, prompt, seconds):
        self.music_calls += 1
        if self.music_error:
            raise PermanentMediaError("music_generation 권한 없음")
        return MediaResult(b"mp3", "elevenlabs", "music_v1", {"seconds": seconds}, 0.4)


_SILENCE: dict[float, bytes] = {}


def silent_mp3(seconds: float) -> bytes:
    """진짜 mp3 (조용한 소리). 녹음을 줄마다 자르는 흐름을 그대로 시험해요."""
    import shutil
    import subprocess
    import tempfile

    if not shutil.which("ffmpeg"):
        pytest.skip("ffmpeg가 없어요")
    seconds = round(seconds, 1)
    if seconds not in _SILENCE:
        with tempfile.TemporaryDirectory() as d:
            out = os.path.join(d, "s.mp3")
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", str(seconds), out], check=True)
            _SILENCE[seconds] = open(out, "rb").read()
    return _SILENCE[seconds]


class Media:
    def __init__(self):
        self.files = {}

    def put(self, key, data, content_type="image/png"):
        self.files[key] = data
        return key

    def get(self, key):
        return self.files.get(key)


def ctx(media, **kw):
    cover = png()
    media.put("series/s1/cover/c.png", cover)
    base = {
        "series": {"id": "s1", "title": "소금 길", "genre": "오컬트", "format": "novel", "brief": {}, "paid": True, "free_episodes": 10},
        "sources": [], "inputs": [("기획안", "# 기획")], "sheets": [], "sheet_names": [],
        "cover": cover, "cover_key": "series/s1/cover/c.png", "promo_id": "p1", "job_id": "job11111-aaaa", "seed": 7, "payload": {},
    }
    return {**base, **kw}


def saver(state=None):
    saves = []
    sv = Saver(state if state is not None else {}, lambda st: saves.append(1))
    return sv, saves


# ── 콘티 ──


def test_plan_forces_one_cover_shot_and_caps_shots():
    data = {**PLAN, "shots": [{**PLAN["shots"][0]} for _ in range(9)]}
    p = _plan_from(data)
    assert len(p["shots"]) == promo.MAX_SHOTS
    assert [s["id"] for s in p["shots"]][:2] == ["s1", "s2"]
    assert sum(s["kind"] == "cover" for s in p["shots"]) == 1
    assert p["meta"]["en"]["hashtags"] == ["webnovel", "korea"]
    assert p["ctaVoice"]["ko"] == "1화 무료로 읽어요."


# ── 1. 컷 그리기 ──


def test_shots_novel_draws_cast_cards_then_stills_and_saves_each_unit():
    media = Media()
    sv, saves = saver()
    painter = Painter()
    c = ctx(media)
    costs = run_promo_shots(c, Writer(), lambda: painter, media, sv)
    st = sv.state
    # 인물 카드 2장 + 컷 3장 (표지 컷은 표지를 그대로 써서 그리지 않아요)
    assert len(painter.calls) == 5
    assert [x["source"] for x in st["cast"]] == ["card", "card"]
    cover_shot = next(s for s in st["shots"] if s["kind"] == "cover")
    assert cover_shot["still"] == "series/s1/cover/c.png"
    assert all(s.get("still") and s.get("picked") for s in st["shots"])
    # Dal과 Yeon이 나오는 컷은 표지 + 인물 카드 2장을 참고 그림으로
    assert painter.calls[-1]["refs"] == 3 and painter.calls[2]["refs"] == 1
    assert len(saves) >= 1 + 2 + 3  # 콘티, 카드마다, 컷마다 바로 저장
    assert st["spent"] == pytest.approx(0.05 + 5 * 0.15)
    assert len(costs) == 6


def test_shots_webtoon_uses_locked_sheet_without_drawing_cards():
    media = Media()
    media.put("series/s1/sheets/yeon.png", png())
    sv, _ = saver()
    painter = Painter()
    c = ctx(media, sheets=[{"name": "Yeon", "sheet": "series/s1/sheets/yeon.png", "face": None}])
    run_promo_shots(c, Writer(), lambda: painter, media, sv)
    yeon = next(x for x in sv.state["cast"] if x["name"] == "Yeon")
    assert yeon["source"] == "sheet" and yeon["image"] == "series/s1/sheets/yeon.png"
    assert len(painter.calls) == 1 + 3  # Dal 카드 1장 + 컷 3장


def test_shots_resume_after_crash_does_not_redraw_or_replan():
    media = Media()
    sv, _ = saver()
    writer = Writer()
    crashing = Painter(stop_at=3)
    with pytest.raises(RuntimeError):
        run_promo_shots(ctx(media), writer, lambda: crashing, media, sv)
    done_stills = [s["id"] for s in sv.state["shots"] if s.get("still")]
    # 다시 시작: 저장된 콘티·카드·컷은 그대로, 남은 컷만
    painter = Painter()
    run_promo_shots(ctx(media), writer, lambda: painter, media, Saver(sv.state, lambda st: None))
    assert writer.calls == 1
    assert len(painter.calls) == 5 - 3
    assert all(s.get("still") for s in sv.state["shots"])
    assert done_stills  # 끝난 컷이 있었어요


def test_one_still_failing_marks_only_that_shot():
    media = Media()
    sv, _ = saver()
    run_promo_shots(ctx(media), Writer(), lambda: Painter(fail_at={2}), media, sv)
    failed = [s for s in sv.state["shots"] if s.get("stillError")]
    assert len(failed) == 1 and not failed[0].get("still")
    assert sum(1 for s in sv.state["shots"] if s.get("still")) == 3  # 표지 컷 + 그린 컷 2장


def test_redo_shot_once_per_job_even_if_job_retries():
    media = Media()
    sv, _ = saver()
    run_promo_shots(ctx(media), Writer(), lambda: Painter(), media, sv)
    sv.state["shots"][0]["clip"] = "old.mp4"
    c = ctx(media, job_id="job22222-bbbb", payload={"redoShots": ["s1"]})
    p = Painter()
    run_promo_shots(c, Writer(), lambda: p, media, sv)
    assert len(p.calls) == 1
    assert "clip" not in sv.state["shots"][0]  # 컷을 다시 그리면 예전 영상은 버려요
    p2 = Painter()
    run_promo_shots(c, Writer(), lambda: p2, media, sv)  # 같은 작업이 재시도돼도
    assert p2.calls == []


def test_replan_only_once_per_job():
    media = Media()
    sv, _ = saver()
    w = Writer()
    run_promo_shots(ctx(media), w, lambda: Painter(), media, sv)
    c = ctx(media, job_id="job33333-cccc", payload={"replan": True})
    run_promo_shots(c, w, lambda: Painter(), media, sv)
    assert w.calls == 2
    run_promo_shots(c, w, lambda: Painter(), media, sv)
    assert w.calls == 2


# ── 2. 영상 만들기 ──


def drawn_state(media):
    sv, _ = saver()
    run_promo_shots(ctx(media), Writer(), lambda: Painter(), media, sv)
    return sv.state


def test_voice_lines_include_title_and_cta_for_picked_shots():
    media = Media()
    st = drawn_state(media)
    st["shots"][1]["picked"] = False
    ids = [i for i, _ in voice_lines(st, "en")]
    assert "s2" not in ids and ids[-2:] == ["title", "cta"]


def test_motion_only_for_picked_and_resumes_without_remaking():
    media = Media()
    st = drawn_state(media)
    st["shots"][0]["picked"] = False
    sv = Saver(st, lambda s: None)
    v = Video()
    run_motion(ctx(media), lambda: v, media, sv, parallel=1)
    assert len(v.calls) == 3
    v2 = Video()
    run_motion(ctx(media), lambda: v2, media, sv, parallel=1)
    assert v2.calls == []


def test_one_clip_failing_marks_only_that_clip():
    media = Media()
    sv = Saver(drawn_state(media), lambda s: None)
    run_motion(ctx(media), lambda: Video(fail={1: ValueError("안전 필터")}), media, sv, parallel=1)
    shots = sv.state["shots"]
    assert sum(1 for s in shots if s.get("clip")) == 3
    assert sum(1 for s in shots if s.get("clipError")) == 1


def test_permanent_error_stops_remaining_clips():
    media = Media()
    sv = Saver(drawn_state(media), lambda s: None)
    v = Video(permanent_on=1)
    with pytest.raises(PermanentMediaError):
        run_motion(ctx(media), lambda: v, media, sv, parallel=1)
    assert len(v.calls) == 2  # 실패한 다음부터는 시작하지 않아요
    assert sum(1 for s in sv.state["shots"] if s.get("clip")) == 1


def test_voice_one_take_per_language_split_into_lines():
    media = Media()
    sv = Saver(drawn_state(media), lambda s: None)
    v = Voice()
    run_voice(ctx(media), lambda: v, media, sv)
    assert len(v.lines) == 2  # 언어마다 한 번에 이어 읽어요
    en = sv.state["voice"]["en"]
    assert set(en) == {"_take", "s1", "s2", "s3", "s4", "title", "cta"}
    assert "[" in v.lines[0][1]  # 연기 지시가 들어가요
    # 자막 낱말에는 [연기 지시]가 없고, 줄마다 0초 근처에서 시작해요
    assert [w for w, _ in en["s1"]["words"]] == "The tide brings the dead.".split()
    assert all(not w.startswith("[") for e in en.values() for w, _ in e["words"])
    assert 0 <= en["s2"]["words"][0][1] < 1.0
    assert media.get(en["s2"]["key"]) and media.get(en["_take"]["key"])
    # 분위기가 정해져 있으면 그 분위기의 목소리로
    assert v.voices[0] in {x["id"] for x in promo.VOICES[sv.state["plan"]["mood"]]["en"]}


def test_voice_redoes_only_changed_language():
    media = Media()
    sv = Saver(drawn_state(media), lambda s: None)
    run_voice(ctx(media), lambda: Voice(), media, sv)
    v = Voice()
    run_voice(ctx(media), lambda: v, media, sv)
    assert v.lines == []
    sv.state["shots"][0]["narration"]["en"] = "The tide is hungry."
    run_voice(ctx(media), lambda: v, media, sv)
    assert [lang for lang, _ in v.lines] == ["en"]
    # 대표가 분위기를 바꾸면 두 언어 모두 그 분위기 목소리로 다시
    sv.state["voiceChoice"] = {"mood": "comedy"}
    v2 = Voice()
    run_voice(ctx(media), lambda: v2, media, sv)
    assert [v2.voices[0] in {x["id"] for x in promo.VOICES["comedy"]["en"]}, v2.voices[1] in {x["id"] for x in promo.VOICES["comedy"]["ko"]}] == [True, True]
    assert "[playful]" in v2.lines[0][1]


def test_split_take_returns_none_when_words_do_not_match():
    from noriva_worker.promo import split_take

    assert split_take([("a", 0, 0.2)], [("s1", "a b")], 1.0) is None
    parts = split_take([("[tense]", 0, 0.1), ("a", 0.1, 0.3), ("b", 0.4, 0.6), ("c", 1.0, 1.2)], [("s1", "a b"), ("s2", "c")], 1.5)
    assert parts[0][0] == 0 and parts[0][1] == pytest.approx(0.8) and parts[1][2] == [("c", pytest.approx(0.15))]


def test_split_take_does_not_carry_long_pauses_into_title_and_end():
    """[pause] 뒤 제목·끝 문구: 앞뒤 긴 쉼을 달고 가지 않아요. 마지막 줄은 끝까지 남겨요."""
    from noriva_worker.promo import split_take

    spans = [("a", 0.0, 0.5), ("b", 0.6, 1.0), ("[pause]", 1.0, 1.1), ("T", 3.0, 3.6), ("[pause]", 3.6, 3.7), ("C", 6.0, 6.8)]
    parts = split_take(spans, [("s1", "a b"), ("title", "T"), ("cta", "C")], 7.0)
    (a1, b1, _), (a2, b2, w2), (a3, b3, w3) = parts
    assert b1 == pytest.approx(1.45)  # 쉼 2초를 통째로 달지 않아요
    assert a2 == pytest.approx(2.85) and b2 == pytest.approx(4.05) and w2 == [("T", pytest.approx(0.15))]
    assert a3 == pytest.approx(5.85) and b3 == pytest.approx(7.0)  # 마지막 낱말 뒤는 녹음 끝까지
    assert all(a < b for a, b, _ in parts) and a2 >= b1 and a3 >= b2


def test_title_and_end_scenes_wait_for_the_voice():
    """제목·끝 문구가 길어도 화면이 먼저 넘어가거나 영상이 끝나 목소리가 잘리지 않아요."""
    from noriva_worker import promo_render as PR

    assert PR.title_duration(0) == pytest.approx(3.2)
    assert PR.end_duration(0) == pytest.approx(3.4)
    for secs in (1.0, 2.5, 4.0):
        assert PR.title_duration(secs) - PR.XF >= 0.7 + secs + 0.5  # 끝 화면이 겹치기 전에 다 읽어요
        assert PR.end_duration(secs) >= 0.55 + secs + 1.0  # 영상이 끝나기 1초 전에 다 읽어요
        assert PR.story_duration(secs + 4) >= PR.NOFF + secs + 4  # 긴 줄도 다음 장면 전에 끝나요


def test_budget_blocks_before_spending():
    media = Media()
    st = drawn_state(media)
    st["spent"] = 7.5
    v = Video()
    with pytest.raises(BudgetError):
        run_promo_render(ctx(media), lambda: v, lambda: Voice(), media, Saver(st, lambda s: None), budget=8)
    assert v.calls == []
    assert estimate_render(st) == pytest.approx(4 * 0.56 + 0.07, abs=0.05)


def test_render_without_music_permission_falls_back(monkeypatch):
    media = Media()
    sv = Saver(drawn_state(media), lambda s: None)
    monkeypatch.setattr(promo, "run_compose", lambda c, m, s: s.update(lambda st: st.setdefault("outputs", {}).update({"en": {}})))
    voice = Voice(music_error=True)
    run_promo_render(ctx(media), lambda: Video(), lambda: voice, media, sv)
    assert sv.state["music"] is None and "권한" in sv.state["musicNote"]
    run_promo_render(ctx(media), lambda: Video(), lambda: voice, media, sv)
    assert sv.state["music"] is None and voice.music_calls == 2  # 권한 오류는 돈이 안 들어서 키를 고친 뒤 다시 시도해요


# ── 실제 DB 흐름 ──


@pytest.fixture
def store():
    try:
        s = Store(DB, only_types=("promo_shots", "promo_render"))
    except psycopg.OperationalError:
        pytest.skip("로컬 Postgres가 없어요")
    yield s


def make_promo(store, job_type="promo_shots", state=None):
    c = store.conn
    sid = c.execute(
        "insert into series (slug, title, genre, format, cover_url, brief) values (%s, '소금 길', '오컬트', 'novel', 'series/x/cover/c.png', '{}'::jsonb) returning id",
        (f"t-{uuid.uuid4().hex[:8]}",),
    ).fetchone()["id"]
    c.execute("insert into artifacts (series_id, stage, status, body) values (%s, 'concept', 'approved', %s)", (sid, Jsonb({"markdown": "# 기획"})))
    pid = c.execute("insert into promo_videos (series_id, state, cover_key) values (%s, %s, 'series/x/cover/c.png') returning id",
                    (sid, Jsonb(state or {}))).fetchone()["id"]
    c.execute("update jobs set status = 'canceled' where status = 'queued' and type in ('promo_shots','promo_render')")
    jid = c.execute("insert into jobs (type, series_id, payload) values (%s, %s, %s) returning id",
                    (job_type, sid, Jsonb({"promoId": str(pid)}))).fetchone()["id"]
    return sid, pid, jid


def test_store_filters_job_types(store):
    sid, pid, jid = make_promo(store)
    other = Store(DB, skip_types=("promo_shots", "promo_render"))
    job = other.claim_next("main")
    assert job is None or job["type"] not in ("promo_shots", "promo_render")
    if job:
        other.conn.execute("update jobs set status = 'queued', attempts = attempts - 1 where id = %s", (job["id"],))
    assert store.claim_next("promo")["id"] == jid


def test_promo_shots_flow_moves_to_picking_and_records_cost(store, monkeypatch):
    sid, pid, jid = make_promo(store)
    media = Media()
    media.put("series/x/cover/c.png", png())
    job = store.claim_next("promo")
    assert job["id"] == jid
    tools = Tools(writer=Writer(), media=media, image_factory=lambda: Painter())
    from noriva_worker.main import process

    process(store, job, tools, Config.from_env())
    row = store.conn.execute("select status, state, error from promo_videos where id = %s", (pid,)).fetchone()
    assert row["status"] == "picking", row["error"]
    assert len(row["state"]["shots"]) == 4 and row["state"]["spent"] > 0
    assert store.conn.execute("select status from jobs where id = %s", (jid,)).fetchone()["status"] == "done"
    n = store.conn.execute("select count(*) as n from cost_ledger where job_id = %s", (jid,)).fetchone()["n"]
    assert n == 6  # 콘티 1 + 카드 2 + 컷 3, 호출마다 한 줄


def test_promo_render_permanent_error_returns_to_picking(store, monkeypatch):
    media = Media()
    media.put("series/x/cover/c.png", png())
    st = drawn_state(media)
    sid, pid, jid = make_promo(store, "promo_render", st)
    from noriva_worker import main

    monkeypatch.setattr(main, "FalVideo", lambda: Video(permanent_on=0))
    job = store.claim_next("promo")
    main.process(store, job, Tools(writer=Writer(), media=media), Config.from_env())
    row = store.conn.execute("select status, error from promo_videos where id = %s", (pid,)).fetchone()
    assert row["status"] == "picking" and "크레딧" in row["error"]
    j = store.conn.execute("select status, attempts from jobs where id = %s", (jid,)).fetchone()
    assert j["status"] == "failed" and j["attempts"] == 1  # 다시 해도 안 되는 오류는 재시도하지 않아요


def teardown_module(_):
    ledger.set_sink(None)


def test_key_id_instead_of_key_is_permanent_with_plain_message():
    from noriva_worker.promo_media import _permanent, _why

    body = '{"detail":{"type":"authentication_error","code":"invalid_api_key","status":"api_key_id_used_as_api_key"}}'
    assert _permanent(400, body)
    assert "sk_" in _why(body)
    assert not _permanent(500, "server busy")


# ── 장르가 분위기를 정해요 (로맨스 작품 예고편이 음산하게 나오던 문제) ──


def test_genre_decides_mood_over_ai_pick():
    assert promo.mood_for_genre("사극 로맨스", "dark") == "romance"
    assert promo.mood_for_genre("오컬트·호러", "dark") == "dark"
    assert promo.mood_for_genre("오컬트·호러", "comedy") == "dark"
    assert promo.mood_for_genre("현대 판타지", "comedy") == "comedy"
    assert promo.mood_for_genre("코믹", "dark") == "comedy"
    assert promo.mood_for_genre("로맨스 판타지", "mystic") == "romance"  # 목록에 없는 장르는 낱말로
    assert promo.mood_for_genre("알 수 없음", "action") == "action"


def test_plan_for_romance_genre_is_romance_even_if_ai_says_dark():
    media = Media()
    sv, _ = saver()
    c = ctx(media, series={"id": "s1", "title": "달빛 혼례", "genre": "사극 로맨스", "format": "novel", "brief": {}})
    task = promo.plan_task(c)
    assert "romance" in task and "사극 로맨스" in task
    promo.run_plan(c, Writer(), sv)  # PLAN의 mood는 dark
    assert sv.state["plan"]["mood"] == "romance"


def test_romance_voice_drops_ominous_delivery_and_dark_music():
    media = Media()
    st = drawn_state(media)
    st["plan"]["mood"] = "romance"
    st["plan"]["music"] = "eerie low drones, horror strings"
    st["shots"][0]["delivery"] = "whispering, ominous"
    st["shots"][1]["delivery"] = "longing"
    script, _ = promo.voice_script(st, "en")
    assert "whisper" not in script and "ominous" not in script
    assert "[warm, smiling] The tide" in script and "[longing]" in script
    assert promo.music_prompt(st).startswith(promo.MOODS["romance"]["music"])
    # 호러 작품은 그대로 음산하게
    st["plan"]["mood"] = "dark"
    assert "[whispering, ominous]" in promo.voice_script(st, "en")[0]
    assert promo.music_prompt(st) == "eerie low drones, horror strings"
    # 'slow' 같은 낱말은 음산한 말이 아니에요
    st["plan"]["mood"] = "romance"
    st["plan"]["music"] = "slow piano, warm glow"
    assert promo.music_prompt(st) == "slow piano, warm glow"


def test_existing_dark_promo_of_romance_work_rerenders_with_romance_voice(monkeypatch):
    media = Media()
    sv = Saver(drawn_state(media), lambda s: None)  # 예전 콘티: mood dark
    monkeypatch.setattr(promo, "run_compose", lambda c, m, s: None)
    c = ctx(media, series={"id": "s1", "title": "달빛 혼례", "genre": "사극 로맨스", "format": "novel", "brief": {}})
    v = Voice()
    run_promo_render(c, lambda: Video(), lambda: v, media, sv)
    assert sv.state["plan"]["mood"] == "romance"
    assert v.voices == [promo.voice_of(sv.state, "en"), promo.voice_of(sv.state, "ko")]
    assert v.voices[1] in {x["id"] for x in promo.VOICES["romance"]["ko"]}
    # 대표가 직접 고른 분위기는 장르보다 앞서요
    sv.state["voiceChoice"] = {"mood": "dark"}
    sv.state["plan"]["mood"] = "dark"
    promo.align_mood(c, sv)
    assert sv.state["plan"]["mood"] == "dark"


@pytest.mark.parametrize("mood", ["romance", "dark"])
def test_mix_without_music_uses_mood_bed(mood, tmp_path):
    """음악 권한이 없을 때 깔 소리: 호러는 낮은 울림·심장 박동, 로맨스는 밝은 화음 (ffmpeg로 실제 합쳐 봐요)."""
    import shutil
    import subprocess

    from noriva_worker import promo_render as PR

    if not shutil.which("ffmpeg"):
        pytest.skip("ffmpeg가 없어요")
    video = str(tmp_path / "v.mp4")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=64x64:d=3", "-c:v", "libx264", video], check=True)
    p = PR.Promo("en", "T", "t", "c", "u", png(), [PR.Scene("story", 1.5), PR.Scene("title", 1.5)], None, mood=mood)
    out = str(tmp_path / "o.mp4")
    PR._mix(p, [0.0, 1.5], 3.0, video, out)
    assert os.path.getsize(out) > 0


# ── 끝 화면 무료 안내: 판매 관리의 무료 회차 설정을 따라요 ──


@pytest.mark.parametrize(
    "series, en, ko",
    [
        ({"paid": True, "free_episodes": 10}, "Episodes 1–10 FREE", "1~10화 무료"),
        ({"paid": True, "free_episodes": 3}, "Episodes 1–3 FREE", "1~3화 무료"),
        ({"paid": True, "free_episodes": 1}, "Episode 1 FREE", "1화 무료"),
        ({"paid": True, "free_episodes": 0}, "Now on NORIVA", "지금 노리바에서"),
        ({"paid": False, "free_episodes": 3}, "Read it FREE", "무료로 보기"),
        ({"paid": True, "free_episodes": 3, "is_dummy": True}, "Read it FREE", "무료로 보기"),
    ],
)
def test_free_cta_follows_sale_setting(series, en, ko):
    c = promo.free_cta(series)
    assert c["cta"] == {"en": en, "ko": ko}
    assert c["ctaVoice"]["en"] and c["ctaVoice"]["ko"]


def test_plan_end_card_uses_free_setting_not_ai_text():
    media = Media()
    sv, _ = saver()
    c = ctx(media)
    run_promo_shots(c, Writer(), lambda: Painter(), media, sv)  # AI는 "1화 무료"라고 썼지만
    assert sv.state["plan"]["cta"] == {"en": "Episodes 1–10 FREE", "ko": "1~10화 무료"}
    assert "1~10화 무료" in promo.plan_task(c)  # 유튜브 설명도 같은 조건으로 쓰게 알려줘요


def test_changing_free_episodes_rerenders_only_end_narration(monkeypatch):
    """무료 회차를 바꾼 뒤 다시 만들면 컷 영상은 다시 만들지 않고, 끝 화면과 내레이션만 다시 만들어요."""
    media = Media()
    sv = Saver(drawn_state(media), lambda s: None)
    monkeypatch.setattr(promo, "run_compose", lambda c, m, s: None)
    c = ctx(media)
    run_promo_render(c, lambda: Video(), lambda: Voice(), media, sv)
    c2 = ctx(media, series={**c["series"], "free_episodes": 5})
    video, v = Video(), Voice()
    run_promo_render(c2, lambda: video, lambda: v, media, sv)
    assert video.calls == []
    assert sv.state["plan"]["cta"]["ko"] == "1~5화 무료"
    assert [lang for lang, _ in v.lines] == ["en", "ko"]
    assert "5화까지 무료로 읽어요." in v.lines[1][1]
    # 설정이 그대로면 아무것도 다시 만들지 않아요
    v2 = Voice()
    run_promo_render(c2, lambda: Video(), lambda: v2, media, sv)
    assert v2.lines == []


def test_voice_lists_match_web_and_moods():
    """목소리 목록은 웹과 같은 파일이고, 분위기마다 맨 앞이 기본 목소리예요."""
    import json
    from pathlib import Path

    from noriva_worker.promo import MOODS, VOICES

    web = Path(__file__).resolve().parents[2] / "web" / "src" / "lib" / "promo-voices.json"
    if web.exists():
        assert json.loads(web.read_text(encoding="utf-8")) == VOICES
    assert set(VOICES) == set(MOODS)
    for mood, by_lang in VOICES.items():
        for lang in ("en", "ko"):
            assert len(by_lang[lang]) >= 3
            assert by_lang[lang][0]["id"] == MOODS[mood][lang]


def test_each_work_gets_a_voice_from_its_mood_and_keeps_paid_voice():
    """작품마다 분위기 목소리 중 하나를 골라요 (웹과 같은 해시). 이미 만든 목소리가 목록에 있으면 그대로 써요."""
    from noriva_worker.promo import VOICES, _fnv, align_voice, pick_voice, voice_of

    assert _fnv("a") == 0xE40C292C
    assert pick_voice("p-123", "romance", "ko") == "CxErO97xpQgQXYmapDKX"
    picks = {pick_voice(f"p-{i}", "romance", "en") for i in range(40)}
    assert len(picks) > 1 and picks <= {v["id"] for v in VOICES["romance"]["en"]}

    made_ko = VOICES["romance"]["ko"][2]["id"]
    sv = Saver({"plan": {"mood": "romance"}, "voice": {"ko": {"_take": {"voice": made_ko}}}}, lambda s: None)
    align_voice({"promo_id": "p-123"}, sv)
    assert sv.state["voicePick"]["ko"] == made_ko
    assert voice_of(sv.state, "en") == pick_voice("p-123", "romance", "en")
    # 대표가 분위기를 바꾸면 그 분위기 목록에서 다시 골라요
    sv.state["voiceChoice"] = {"mood": "comedy"}
    align_voice({"promo_id": "p-123"}, sv)
    assert sv.state["voicePick"]["mood"] == "comedy"
    assert voice_of(sv.state, "ko") in {v["id"] for v in VOICES["comedy"]["ko"]}
    # 대표가 직접 고른 목소리가 가장 먼저예요
    sv.state["voiceChoice"]["ko"] = "abcdefghijklmnopqrst"
    assert voice_of(sv.state, "ko") == "abcdefghijklmnopqrst"

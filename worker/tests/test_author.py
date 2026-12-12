"""작가 스타일 (docs/08): 설계서 정리, 문체 지문·일치도, 과제·점검에 붙는 절, 후보 만들기 이어 하기. 키나 비용이 들지 않아요."""

import pytest

from noriva_worker.author import (
    MAX_DRAFT,
    PRESETS,
    author_block,
    presets_for,
    author_of,
    clean_author,
    fingerprint,
    match,
    run_author_style,
    voice_for,
)
from noriva_worker.llm import JSONResult, LLMResult, TruncatedError
from noriva_worker.novel import run_copyedit, run_manuscript
from noriva_worker.prompts import render_task, system_for
from noriva_worker.textcheck import rules_for
from noriva_worker.voice import rhythm_block

PAST = "\n".join(
    [
        "막돌은 문을 열었다. 방 안은 조용했다.",
        '"누구 없소?"',
        "대답은 없었다. 그는 신발을 벗고 마루에 올랐다. 바닥이 차가웠다.",
        "부엌 쪽에서 물 떨어지는 소리가 났다.",
    ]
    * 10
)
PRESENT = "\n".join(
    [
        "나는 문을 연다. 방 안은 조용하고, 나는 괜히 헛기침부터 한다.",
        '"누구 없어요?"',
        "대답이 없다. 내가 신발을 벗는 동안 부엌 쪽에서 물 떨어지는 소리가 난다.",
    ]
    * 10
)

AUTHOR = {
    "name": "투덜대는 1인칭 현재형",
    "pitch": "속으로 투덜대는 주인공 곁에서 같이 걷는 느낌",
    "pov": "first",
    "tense": "present",
    "narrator": "가깝고 수다스럽다",
    "signatures": ["장면 끝을 엉뚱한 한 줄로"],
    "avoid": ["고개를 끄덕였다"],
    "metrics": {"avg_lo": 15, "avg_hi": 35, "short_max": 70, "past_max": 20, "dialogue_lo": 20, "dialogue_hi": 50, "para_lo": 1, "para_hi": 3},
    "exemplar": "나는 문을 연다.",
}


def series(author=AUTHOR, fmt="novel", voice=None):
    brief = {"tone": "", "memo": "", "ageRating": "15"}
    if author is not None:
        brief["authorStyle"] = author
    if voice is not None:
        brief["voice"] = voice
    return {"id": "s1", "title": "시험", "genre": "코믹", "format": fmt, "brief": brief}


def test_clean_author_fills_defaults_and_clamps():
    a = clean_author({"name": "  담담한  관찰자 ", "pov": "weird", "metrics": {"avg_lo": 90, "avg_hi": 5, "short_max": 500}})
    assert a["name"] == "담담한 관찰자"
    assert a["pov"] == "third" and a["tense"] == "past"
    m = a["metrics"]
    assert m["avg_lo"] <= m["avg_hi"] and m["short_max"] == 95
    assert clean_author({"pov": "first"}) is None  # 이름 없으면 설계서 없음


def test_author_only_for_novels_and_existing_works_unchanged():
    assert author_of(series(fmt="webtoon")) is None
    assert author_of(series(author=None)) is None
    # 작가 스타일이 없는 작품(이미 연재 중인 작품)은 시스템 프롬프트가 예전과 같아요
    ctx = {"series": series(author=None), "guidelines": []}
    assert "이 작품의 작가" not in system_for("manuscript", ctx)
    assert "이 작품의 작가" in system_for("manuscript", {"series": series(), "guidelines": []})
    assert "이 작품의 작가" not in system_for("concept", {"series": series(), "guidelines": []})


def test_voice_style_and_sample_yield_to_author():
    v = voice_for(series(voice={"style": "lyrical", "level": 2, "sample": "샘플", "speech": [{"name": "막돌", "politeness": "formal"}]}))
    assert v["style"] == "" and v["sample"] == "" and v["level"] == 2 and v["speech"]
    v2 = voice_for(series(author=None, voice={"style": "lyrical", "level": 2, "sample": "샘플"}))
    assert v2["style"] == "lyrical" and v2["sample"] == "샘플"


def test_fingerprint_tells_past_third_from_present_first():
    p, q = fingerprint(PAST), fingerprint(PRESENT)
    assert p["past_ratio"] > 80 and p["present_ratio"] == 0 and p["first_person_per_1k"] == 0
    assert q["present_ratio"] > 60 and q["past_ratio"] == 0 and q["first_person_per_1k"] > 3
    assert 20 <= p["dialogue_ratio"] <= 30


def test_match_scores_own_voice_high_and_other_voice_low():
    a = clean_author(AUTHOR)
    good = match(fingerprint(PRESENT), a)
    bad = match(fingerprint(PAST), a)
    assert good["total"] >= 85
    assert bad["total"] < 70
    assert sum(i["max"] for i in good["items"]) == 100


def test_house_tics_counted():
    fp = fingerprint("그는 고개를 숙였다. 다시 고개를 들었다. 또 고개를 저었다.\n영등달, 그러니까 할망이 머무는 달이었다.\n이매탈이었다.")
    assert fp["tics"]["고개를"] == 3 and fp["tics"]["그러니까 풀이"] == 1 and fp["tics"]["한 줄 폭로"] == 1


def test_task_and_rhythm_use_author_targets():
    a = clean_author(AUTHOR)
    block = author_block(a)
    assert "1인칭" in block and "현재형" in block and "나는 문을 연다." in block and "고개를" in block
    r = rhythm_block(author=a)
    assert "현재형" in r and "20자 이하 짧은 문장은 서술 문장의 70%까지" in r
    assert "4개 넘게" not in r  # 공통 숫자 규칙을 쓰지 않아요
    assert "4개 넘게" in rhythm_block()  # 작가 스타일이 없으면 예전 그대로
    ctx = {"series": {**series(voice={"style": "lyrical", "level": 3}), "sources": []}, "sources": [], "inputs": [], "payload": {}}
    task = render_task("manuscript", ctx)
    assert "작가 '투덜대는 1인칭 현재형'의 목표값" in task
    assert "서정체" not in task  # 한 줄 문체는 설계서에 양보


def test_check_adds_author_rule_for_manuscript_only():
    ctx = {"series": series(), "inputs": []}
    assert any(c == "AU-1" for c, _ in rules_for("manuscript", ctx))
    assert not any(c == "AU-1" for c, _ in rules_for("plot", ctx))
    assert not any(c == "AU-1" for c, _ in rules_for("manuscript", {"series": series(author=None)}))


def res(text=""):
    return LLMResult(text=text, model="claude-opus-5-5", usage={"input_tokens": 10, "output_tokens": 10}, cost_usd=0.01)


class Writer:
    def __init__(self, passages=None, fail_at=None, truncate_at=None):
        self.passages = list(passages or [])
        self.fail_at = fail_at
        self.truncate_at = truncate_at
        self.writes = []
        self.jsons = []

    def json(self, system, task, schema, effort=None, max_tokens=32000):
        self.jsons.append(task)
        if "candidates" in schema["properties"]:
            m = __import__("re").search(r"후보 (\d+)개", task)
            cands = [{**AUTHOR, "preset": "", "name": f"후보{len(self.jsons)}-{i}"} for i in range(int(m.group(1)) if m else 3)]
            return JSONResult(data={"scene": {"title": "문 앞", "summary": "주인공이 빈집에 들어간다."}, "candidates": cands}, result=res())
        if "revised" in schema["properties"]:
            return JSONResult(data={"revised": PRESENT, "changes": [], "warnings": [], "summary": "ok"}, result=res())
        if "habits" in schema["properties"]:
            return JSONResult(data={"fixes": [], "terms": [], "habits": [], "summary": ""}, result=res())
        return JSONResult(data={"items": [{"code": "AU-1", "ok": True, "severity": "major", "note": ""}], "summary": ""}, result=res())

    def write(self, system, task):
        n = len(self.writes)
        self.writes.append(task)
        if self.fail_at == n:
            raise RuntimeError("크레딧 부족")
        if self.truncate_at == n:
            raise TruncatedError("빈 결과", res())
        return res(self.passages[n] if n < len(self.passages) else PRESENT)


def actx(**kw):
    c = {"series": series(author=None), "inputs": [("② 스토리", "1화: 빈집")], "direction": "", "sample": ""}
    c.update(kw)
    return c


def test_author_style_saves_each_unit_and_resume_skips_done():
    saves = []
    w = Writer(fail_at=1)
    with pytest.raises(RuntimeError):
        run_author_style(actx(), w, None, lambda st: saves.append(__import__("copy").deepcopy(st)))
    # 후보 설계와 첫 시험 문단은 이미 저장됐어요
    last = saves[-1]
    assert len(last["candidates"]) == 3 and last["candidates"][0].get("passage") and not last["candidates"][1].get("passage")
    assert last["candidates"][0]["match"]["total"] >= 85

    # 다시 시작: 후보 설계(json)를 다시 하지 않고, 남은 두 문단만 써요
    w2 = Writer()
    state, costs = run_author_style(actx(), w2, last, lambda st: None)
    assert w2.jsons == [] and len(w2.writes) == 2
    assert all(c.get("passage") for c in state["candidates"]) and state["done"] is True
    assert len(costs) == 2


def test_author_style_truncated_passage_is_skipped_not_fatal():
    w = Writer(truncate_at=0)
    state, costs = run_author_style(actx(sample="내 글이다. 나는 쓴다."), w, None, lambda st: None)
    assert state["candidates"][0].get("passage_error") and state["candidates"][1].get("passage")
    assert len(costs) == 4  # 설계 1 + 빈 문단 1 + 문단 2
    assert "대표의 글" in w.jsons[0]


def test_manuscript_and_copyedit_carry_author_match():
    guide = [{"scope": "global", "version": 1, "body": {"role": "웹소설", "rules": [], "banned": []}}]
    c = {"series": series(), "guidelines": guide, "inputs": [], "payload": {}}
    w = Writer(passages=["# 1화\n\n" + PRESENT * 4])
    body, _ = run_manuscript(c, w, system_for("manuscript", c), render_task("manuscript", {**c, "sources": []}))
    assert body["author_match"]["author"] == AUTHOR["name"] and body["author_match"]["total"] >= 85
    c2 = {**c, "input_bodies": {"manuscript": {"markdown": PAST}}}
    body2, _ = run_copyedit(c2, w, system_for("copyedit", c2))
    assert "author_match" in body2
    assert "작가 스타일" in w.jsons[-1]


# ── 실제 DB로 작업 'author_style' (후보 저장, 이어 하기, 비용 장부) ──

import os  # noqa: E402
import uuid  # noqa: E402

import psycopg  # noqa: E402
from psycopg.types.json import Jsonb  # noqa: E402

from noriva_worker.config import Config  # noqa: E402
from noriva_worker.handlers import Tools  # noqa: E402
from noriva_worker.main import process  # noqa: E402
from noriva_worker.store import Store  # noqa: E402

DB = os.environ.get("TEST_DATABASE_URL", "postgres://postgres@localhost:5432/noriva")


@pytest.fixture
def store():
    try:
        s = Store(DB)
    except psycopg.OperationalError:
        pytest.skip("로컬 Postgres가 없어요")
    yield s


def cfg():
    return Config(database_url=DB, sqs_queue_url="", aws_region="ap-northeast-2", model="claude-opus-5-5", effort="high",
                  max_attempts=3, poll_seconds=0, image_model="x", image_price=0, art_candidates=1, art_pass_score=80,
                  art_max_panels=10, art_parallel=1, idle_minutes=0, ecs_cluster="", ecs_service="")


def test_author_style_job_saves_draft_and_resumes_after_crash(store):
    c = store.conn
    sid = c.execute(
        "insert into series (slug, title, genre, format, brief) values (%s, '시험', '코믹', 'novel', %s) returning id",
        (f"a-{uuid.uuid4().hex[:8]}", Jsonb({"ageRating": "15", "voice": {"style": "", "level": 3}})),
    ).fetchone()["id"]
    c.execute("insert into artifacts (series_id, stage, status, body) values (%s, 'concept', 'approved', %s)", (sid, Jsonb({"markdown": "# 빈집"})))
    job = c.execute(
        "insert into jobs (type, series_id, status, attempts, payload) values ('author_style', %s, 'running', 1, %s) returning *",
        (sid, Jsonb({"direction": "더 가볍게"})),
    ).fetchone()
    # 두 번째 시험 문단에서 작업기가 꺼진 것처럼 멈춰요
    with pytest.raises(RuntimeError):
        w = Writer(fail_at=1)
        ctx = store.author_style_context(job)
        run_author_style(ctx, w, ctx["saved"], lambda st: store.save_author_draft(job, st))
    d = c.execute("select brief->'authorStyleDraft' as d from series where id=%s", (sid,)).fetchone()["d"]
    assert d["jobId"] == str(job["id"]) and len(d["candidates"]) == 3 and d["candidates"][0]["passage"] and not d.get("done")

    # 같은 작업을 다시 돌리면 후보 설계를 다시 하지 않고 남은 문단만 써요
    w2 = Writer()
    process(store, job, Tools(writer=w2), cfg())
    assert w2.jsons == [] and len(w2.writes) == 2
    row = c.execute("select brief, (select status from jobs where id=%s) as st from series where id=%s", (job["id"], sid)).fetchone()
    d = row["brief"]["authorStyleDraft"]
    assert row["st"] == "done" and d["done"] is True and d["direction"] == "더 가볍게"
    assert all(x.get("passage") for x in d["candidates"])
    assert row["brief"]["voice"]["level"] == 3  # 다른 설정은 그대로
    n = c.execute("select count(*) as n from cost_ledger where job_id=%s", (job["id"],)).fetchone()["n"]
    assert n >= 2


# ── 장르별 개성 카드 (대표 요청 2026-12-12) ──


def test_presets_same_file_as_web_and_cover_every_genre():
    from pathlib import Path

    from noriva_worker.genre import GENRE_MOOD

    web = Path(__file__).resolve().parents[2] / "web" / "src" / "lib" / "author-presets.json"
    mine = Path(__file__).resolve().parents[1] / "noriva_worker" / "author_presets.json"
    assert web.read_text(encoding="utf-8") == mine.read_text(encoding="utf-8")
    assert set(PRESETS["genres"]) == set(GENRE_MOOD)
    keys = [c["key"] for cards in [*PRESETS["genres"].values(), PRESETS["fallback"]] for c in cards]
    assert len(keys) == len(set(keys))
    for cards in PRESETS["genres"].values():
        assert len(cards) >= 5 and all(c["name"] and c["pitch"] and c["hint"] for c in cards)
    assert presets_for("로판")[0]["key"].startswith("rf-") and presets_for("우주 SF") == PRESETS["fallback"]


def test_picked_cards_make_that_many_candidates_in_order():
    keys = [c["key"] for c in presets_for("코믹")[:5]]
    w = Writer()
    state, costs = run_author_style(actx(presets=keys), w, None, lambda st: None)
    assert [c["preset"] for c in state["candidates"]] == keys
    assert len(w.writes) == 5 and len(costs) == 6  # 설계 1 + 시험 문단 5
    assert "대표가 고른 개성 카드" in w.jsons[0] and presets_for("코믹")[0]["name"] in w.jsons[0]


def test_no_cards_picks_three_from_genre_and_sample_counts_as_one():
    w = Writer()
    state, _ = run_author_style(actx(), w, None, lambda st: None)
    assert len(state["candidates"]) == 3 and "이 장르의 개성 카드" in w.jsons[0] and "서로 가장 다른 3개" in w.jsons[0]
    w2 = Writer()
    keys = [c["key"] for c in presets_for("코믹")]
    state2, _ = run_author_style(actx(presets=keys, sample="내 글이다."), w2, None, lambda st: None)
    assert len(state2["candidates"]) == 5  # 대표의 글 1 + 카드 4 (한 번에 5개까지)
    assert state2["candidates"][0]["preset"] == "sample" and [c["preset"] for c in state2["candidates"][1:]] == keys[:4]


def test_append_keeps_old_candidates_and_scene_and_writes_only_new():
    old = [{**AUTHOR, "name": f"예전{i}", "passage": "예전 문단", "match": None} for i in range(3)]
    keep = {"scene": {"title": "문 앞", "summary": "빈집"}, "candidates": old}
    keys = [c["key"] for c in presets_for("코믹")[:2]]
    w = Writer()
    state, costs = run_author_style(actx(presets=keys, keep=keep), w, None, lambda st: None)
    assert state["candidates"][:3] == old and len(state["candidates"]) == 5
    assert state["scene"] == {"title": "문 앞", "summary": "빈집"}
    assert len(w.writes) == 2 and len(costs) == 3
    assert "이미 만든 후보" in w.jsons[0] and "예전0" in w.jsons[0]
    # 카드 없이 더 만들면 이미 쓴 카드는 빼고 골라요
    used = [{**AUTHOR, "name": "쓴 카드", "passage": "p", "preset": presets_for("코믹")[0]["key"]}]
    w3 = Writer()
    run_author_style(actx(keep={"scene": keep["scene"], "candidates": used}), w3, None, lambda st: None)
    assert presets_for("코믹")[0]["name"] not in w3.jsons[0].split("## 이 장르의 개성 카드")[1].split("## 이미")[0]
    # 쌓인 후보가 상한에 가까우면 남은 자리만큼만 만들어요
    many = {"scene": keep["scene"], "candidates": [{**AUTHOR, "name": f"x{i}", "passage": "p"} for i in range(MAX_DRAFT - 1)]}
    w2 = Writer()
    state2, _ = run_author_style(actx(presets=keys, keep=many), w2, None, lambda st: None)
    assert len(state2["candidates"]) == MAX_DRAFT and len(w2.writes) == 1


def test_author_style_append_job_keeps_previous_draft(store):
    c = store.conn
    prev = {"jobId": "old", "scene": {"title": "문 앞", "summary": "빈집"}, "candidates": [{**AUTHOR, "name": "예전", "passage": "예전 문단"}], "done": True, "at": "x"}
    sid = c.execute(
        "insert into series (slug, title, genre, format, brief) values (%s, '시험', '코믹', 'novel', %s) returning id",
        (f"a-{uuid.uuid4().hex[:8]}", Jsonb({"ageRating": "15", "authorStyleDraft": prev})),
    ).fetchone()["id"]
    c.execute("insert into artifacts (series_id, stage, status, body) values (%s, 'concept', 'approved', %s)", (sid, Jsonb({"markdown": "# 빈집"})))
    key = presets_for("코믹")[0]["key"]
    job = c.execute(
        "insert into jobs (type, series_id, status, attempts, payload) values ('author_style', %s, 'running', 1, %s) returning *",
        (sid, Jsonb({"presets": [key], "append": True})),
    ).fetchone()
    w = Writer()
    process(store, job, Tools(writer=w), cfg())
    d = c.execute("select brief->'authorStyleDraft' as d from series where id=%s", (sid,)).fetchone()["d"]
    assert [x["name"] for x in d["candidates"]][0] == "예전" and len(d["candidates"]) == 2
    assert d["candidates"][1]["preset"] == key and d["scene"]["title"] == "문 앞" and len(w.writes) == 1

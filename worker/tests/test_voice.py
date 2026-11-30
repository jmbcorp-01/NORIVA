"""작품 문체 프로필(문체·난이도·말투 카드): 과제에 들어가는지, 점검 규칙, 난이도 어림, 다시 쓰기, 말풍선 글자 수. 키나 비용이 들지 않아요."""

from pathlib import Path

import pytest

from noriva_worker.handlers import Tools, run_stage
from noriva_worker.llm import JSONResult, LLMResult
from noriva_worker.novel import run_copyedit
from noriva_worker.prompts import render_task
from noriva_worker.textcheck import rules_for, write_checked
from noriva_worker.visual import StageInputError, scene_text
from noriva_worker.voice import analyze, bubble_cap, bubble_checks, find_words, render_voice, tone_prompt, voice_of

VOICE = {
    "style": "hardboiled",
    "level": 2,
    "sample": "비가 왔다. 그는 우산을 펴지 않았다.",
    "parts": {"narration": {"style": "lyrical", "level": 4}},
    "speech": [{"name": "수로", "politeness": "casual", "dialect": "경상도", "archaic": False, "tics": "됐나?", "sample": "니 뭐 하노"}],
    "glossary": [{"term": "소금 고리", "meaning": "귀신이 넘지 못하게 소금으로 그린 원"}],
}


def series(fmt="novel", voice=VOICE):
    brief = {"tone": "정적인 공포", "ageRating": "12", "audience": "", "memo": ""}
    if voice is not None:
        brief["voice"] = voice
    return {"id": "s1", "title": "소금과 향", "title_en": "", "genre": "오컬트", "format": fmt, "brief": brief}


def res(text):
    return LLMResult(text=text, model="claude-opus-5-5", usage={"input_tokens": 10, "output_tokens": 10}, cost_usd=0.01)


def ctx(**kw):
    c = {"series": series(), "sources": [], "inputs": [], "guidelines": [], "payload": {}}
    c.update(kw)
    return c


def test_shared_data_file_matches_web():
    here = Path(__file__).resolve().parents[1] / "noriva_worker" / "voice_data.json"
    web = Path(__file__).resolve().parents[2] / "web" / "src" / "lib" / "voice-data.json"
    assert here.read_text(encoding="utf-8") == web.read_text(encoding="utf-8")


def test_series_without_profile_keeps_old_prompt():
    c = ctx(series=series(voice=None))
    assert voice_of(c["series"]) is None
    assert "문체·난이도" not in render_task("manuscript", c)
    assert rules_for("manuscript", c) == [r for r in rules_for("manuscript", c) if not r[0].startswith("VC")]


def test_profile_goes_into_every_text_task():
    t = render_task("manuscript", ctx())
    assert "## 문체·난이도" in t
    assert "하드보일드" in t and "2단계 · 청소년" in t
    assert "비가 왔다" in t  # 대표의 문체 샘플
    assert "수로: 반말, 사투리: 경상도, 말버릇: 됐나?" in t
    assert "소금 고리" in t
    # 목표보다 어려운 말은 쉬운 말과 함께 알려 줘요
    assert "망자→죽은 사람" in t


def test_webtoon_parts_and_bubble_caps():
    v = voice_of(series("webtoon"))
    assert bubble_cap(v, "dialogue") == 25  # 2단계 대사
    assert bubble_cap(v, "narration") == 60  # 내레이션만 4단계
    t = render_voice(v, "webtoon", "plot")
    assert "말풍선 하나에 25자 이내" in t and "한 칸에 60자 이내" in t and "서정체" in t


def test_scene_overrides_from_payload():
    t = render_task("manuscript", ctx(payload={"voice_scenes": [{"scene": 2, "style": "humor", "note": "숨 돌리는 장면"}]}))
    assert "2번째 장면: 유머체" in t and "숨 돌리는 장면" in t


def test_voice_rules_are_major_and_trigger_one_rewrite():
    class W:
        def __init__(self):
            self.writes, self.checks = [], 0

        def write(self, system, task):
            self.writes.append(task)
            return res("# 1화\n\n고친 원고.")

        def json(self, system, task, schema, effort=None, max_tokens=0):
            self.checks += 1
            assert "VC-1" in task and "VC-3" in task
            ok = self.checks > 1
            # 모델이 minor라고 해도 문체 규칙은 major로 봐요
            return JSONResult(data={"items": [{"code": "VC-1", "ok": ok, "severity": "minor", "note": "문장이 길어요"}], "summary": ""}, result=res(""))

    w = W()
    body, costs = write_checked("manuscript", ctx(), w, "sys", "task")
    assert len(w.writes) == 2 and w.checks == 2
    assert body["checks"]["first_failed"] == ["VC-1"]
    assert len(costs) == 4


def test_analyze_easy_and_hard_text():
    easy = "# 1화\n\n" + "\n\n".join(["비가 왔다. 문이 열렸다. 수로가 웃었다."] * 20)
    hard = "# 1화\n\n" + "\n\n".join(
        ["삼경이 지나자 망자의 혼백이 서낭당 금줄 너머로 스며들었고, 강신무는 명두를 들어 역신의 기척을 가늠하며 진오귀굿의 공수를 기다렸다."] * 10
    )
    a, b = analyze(easy, 2), analyze(hard, 2)
    assert a["status"] in ("ok", "easy") and a["score"] < 2
    assert b["status"] == "hard" and b["score"] >= 4
    words = {w["word"] for w in b["hard_words"]}
    assert {"삼경", "망자", "강신무", "진오귀굿"} <= words
    assert b["long_sentences"] == 10


def test_find_words_counts_longest_first_and_stems():
    hits = {w["word"]: w["count"] for w in find_words("박수무당이 괴이한 소리를 들었다. 괴이했다.")}
    assert hits.get("박수무당") == 1
    assert hits.get("괴이하다") == 2


def test_bubble_checks_flag_long_bubbles_only_with_profile():
    panels = [
        {"index": 1, "bubbles": [{"speaker": "suro", "shape": "speech", "text": {"ko": "가" * 30, "en": ""}}]},
        {"index": 2, "bubbles": [{"speaker": "narration", "shape": "narration", "text": {"ko": "나" * 30, "en": ""}}]},
    ]
    assert bubble_checks(panels, None) is None
    vc = bubble_checks(panels, voice_of(series("webtoon")))
    assert [o["panel"] for o in vc["over"]] == [1]  # 내레이션 상한은 60자


def test_art_tone_only_when_turned_on():
    v = voice_of(series("webtoon"))
    assert tone_prompt(v, "eerie") == ""
    on = {**v, "artTone": {"on": True, "map": {"daily": "warm_soft"}}}
    assert "Eerie" in tone_prompt(on, "eerie")
    assert "Warm" in tone_prompt(on, "daily")
    assert tone_prompt({**on, "artTone": {"on": True, "map": {"sad": "none"}}}, "sad") == ""
    plan = {"scenes": [{"id": 1, "place": "shrine", "mood": "eerie"}]}
    assert "Color and light tone" in scene_text(plan, {"scene": 1}, on)
    assert "Color and light tone" not in scene_text(plan, {"scene": 1}, v)


class Rewriter:
    def __init__(self):
        self.writes = []

    def write(self, system, task):
        self.writes.append(task)
        return res("# 1화 소금\n\n비가 왔다. 수로가 문을 열었다.")


def test_rewrite_uses_saved_manuscript_and_pays_once():
    w = Rewriter()
    draft = "# 1화 소금\n\n삼경이 지나자 망자의 혼백이 서낭당 금줄 너머로 스며들었다."
    c = ctx(payload={"rewrite_level": 1}, previous_body={"stage": "manuscript", "markdown": draft})
    body, costs = run_stage("manuscript", c, Tools(writer=w))
    assert len(w.writes) == 1 and len(costs) == 1
    assert "1단계 · 초등 고학년" in w.writes[0] and draft in w.writes[0]
    assert "삼경→한밤중" in w.writes[0]
    assert body["rewrite"]["level"] == 1 and body["voice"]["target"] == 1
    assert body["rewrite"]["before"]["status"] == "hard"


def test_rewrite_without_manuscript_stops_before_paying():
    w = Rewriter()
    with pytest.raises(StageInputError):
        run_stage("manuscript", ctx(payload={"rewrite_level": 2}), Tools(writer=w))
    assert w.writes == []


def test_copyedit_checks_voice_and_reports_level():
    class W:
        def json(self, system, task, schema, max_tokens=0):
            assert "8. 문체·난이도" in task and "하드보일드" in task
            return JSONResult(data={"revised": "# 1화\n\n비가 왔다.", "changes": [], "warnings": [], "summary": ""}, result=res(""))

    body, _ = run_copyedit(ctx(input_bodies={"manuscript": {"markdown": "# 1화\n\n비가 왔다."}}), W(), "sys")
    assert body["voice"]["target"] == 2


def test_rewrite_job_through_real_db_reads_base_manuscript():
    """스튜디오 '난이도 맞춰 다시 쓰기'가 넣는 작업(rewrite_level, base_artifact_id)을 실제 DB로 처리해요."""
    import os
    import uuid

    import psycopg
    from psycopg.types.json import Jsonb

    from noriva_worker.config import Config
    from noriva_worker.main import process
    from noriva_worker.store import Store

    db = os.environ.get("TEST_DATABASE_URL", "postgres://postgres@localhost:5432/noriva")
    try:
        store = Store(db)
    except psycopg.OperationalError:
        pytest.skip("로컬 Postgres가 없어요")
    c = store.conn
    brief = {"tone": "", "ageRating": "15", "audience": "", "memo": "", "voice": {"style": "plain", "level": 3}}
    sid = c.execute(
        "insert into series (slug, title, genre, format, brief) values (%s, '시험', '오컬트', 'novel', %s) returning id",
        (f"v-{uuid.uuid4().hex[:8]}", Jsonb(brief)),
    ).fetchone()["id"]
    eid = c.execute("insert into episodes (series_id, number) values (%s, 1) returning id", (sid,)).fetchone()["id"]
    draft = "# 1화\n\n삼경이 지나자 망자의 혼백이 스며들었다."
    base = c.execute(
        "insert into artifacts (series_id, episode_id, stage, status, body) values (%s, %s, 'manuscript', 'pending_review', %s) returning id",
        (sid, eid, Jsonb({"stage": "manuscript", "markdown": draft})),
    ).fetchone()["id"]
    aid = c.execute(
        "insert into artifacts (series_id, episode_id, stage, status, attempt) values (%s, %s, 'manuscript', 'generating', 2) returning id",
        (sid, eid),
    ).fetchone()["id"]
    jid = c.execute(
        "insert into jobs (type, series_id, episode_id, artifact_id, payload) values ('manuscript', %s, %s, %s, %s) returning id",
        (sid, eid, aid, Jsonb({"rewrite_level": 1, "base_artifact_id": str(base)})),
    ).fetchone()["id"]
    job = store.claim_by_id(str(jid), "test")
    w = Rewriter()
    process(store, job, Tools(writer=w), Config.from_env())
    body = c.execute("select status, body from artifacts where id = %s", (aid,)).fetchone()
    assert body["status"] == "pending_review"
    assert body["body"]["rewrite"]["level"] == 1
    assert draft in w.writes[0]
    cost = c.execute("select count(*) n from cost_ledger where job_id = %s", (jid,)).fetchone()["n"]
    assert cost == 1  # 쓰기 한 번의 비용이 장부에 남아요

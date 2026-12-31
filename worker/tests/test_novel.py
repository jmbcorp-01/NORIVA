"""웹소설 단계(docs/07): 분량 세기, 분량 고쳐 쓰기, 퇴고·교정, 실제 DB로 집필 → 퇴고 흐름. 키나 비용이 들지 않아요."""

import os
import uuid

import psycopg
import pytest
from psycopg.types.json import Jsonb

from noriva_worker.config import Config
from noriva_worker.handlers import Tools
from noriva_worker.llm import JSONResult, LLMResult
from noriva_worker.main import process
from noriva_worker.novel import char_count, clean_terms, known_terms, run_copyedit, run_manuscript, stats
from noriva_worker.prompts import render_guidelines, render_task
from noriva_worker.store import Store

DB = os.environ.get("TEST_DATABASE_URL", "postgres://postgres@localhost:5432/noriva")


def text_of(n: int, title: str = "# 1화 소금") -> str:
    para = "가" * 99 + "."  # 100자 문단
    body = "\n\n".join([para] * (n // 100))
    return f"{title}\n\n{body}"


def res(text: str) -> LLMResult:
    return LLMResult(text=text, model="claude-opus-5-5", usage={"input_tokens": 100, "output_tokens": 100}, cost_usd=0.01)


class Writer:
    """write는 순서대로 준비한 원고를, json은 점검(통과)이나 교정 결과를 돌려줘요."""

    def __init__(self, drafts, copyedit=None, prose=None, prose_error=None):
        self.drafts = list(drafts)
        self.copyedit = copyedit
        self.prose = prose
        self.prose_error = prose_error
        self.writes = []
        self.jsons = []
        self.polish = []

    def write(self, system, task):
        self.writes.append((system, task))
        return res(self.drafts.pop(0))

    def json(self, system, task, schema, effort=None, max_tokens=32000):
        if "habits" in schema["properties"]:  # 문장 다듬기
            self.polish.append(task)
            if self.prose_error:
                raise self.prose_error
            return JSONResult(data=self.prose or {"fixes": [], "terms": [], "habits": [], "summary": ""}, result=res(""))
        self.jsons.append((system, task))
        if "revised" in schema["properties"]:
            return JSONResult(data=self.copyedit, result=res(""))
        return JSONResult(data={"items": [{"code": "N-2", "ok": True, "severity": "major", "note": "ok"}], "summary": "통과"}, result=res(""))


def ctx(**kw):
    c = {"guidelines": [{"scope": "global", "version": 1, "body": {"role": "웹소설", "rules": [{"code": "N-2", "text": "분량"}], "banned": []}}], "inputs": []}
    c.update(kw)
    return c


def test_char_count_ignores_title_and_breaks():
    t = "# 1화 제목\n\n가 나 다\n\n* * *\n\n라마"
    assert char_count(t) == len("가 나 다") + len("라마")
    assert stats(text_of(5200))["in_range"] is True
    assert stats(text_of(3000))["in_range"] is False


def test_manuscript_in_range_is_not_rewritten():
    w = Writer([text_of(5200)])
    body, costs = run_manuscript(ctx(), w, "sys", "task")
    assert len(w.writes) == 1
    assert body["stats"]["chars"] == 5200 and body["length_fixed"] is False
    assert len(costs) == 3  # 초안 + 점검 + 문장 다듬기


def test_short_manuscript_gets_one_length_fix():
    w = Writer([text_of(3000), text_of(5300)])
    body, costs = run_manuscript(ctx(), w, "sys", "task")
    assert len(w.writes) == 2
    assert "3000자" in w.writes[1][1] and "늘려라" in w.writes[1][1]
    assert body["length_fixed"] is True and body["stats"]["chars"] == 5300


def test_length_fix_kept_only_if_closer():
    w = Writer([text_of(8000), text_of(9000)])
    body, _ = run_manuscript(ctx(), w, "sys", "task")
    assert body["length_fixed"] is False and body["stats"]["chars"] == 8000


def test_copyedit_keeps_original_and_flags_length():
    draft = text_of(5200)
    ce = {"revised": text_of(4000), "changes": [{"before": "가", "after": "나", "reason": "맞춤법", "kind": "spelling"}], "warnings": [], "summary": "고쳤어요"}
    w = Writer([], copyedit=ce)
    body, costs = run_copyedit(ctx(input_bodies={"manuscript": {"markdown": draft}}, banned_terms=[{"kind": "dialogue_ko", "term": "모든 것이 바뀌었다"}]), w, "sys")
    assert body["original"] == draft and body["markdown"] == ce["revised"]
    assert body["stats_before"]["chars"] == 5200
    assert any(x["kind"] == "length" for x in body["warnings"])
    assert "모든 것이 바뀌었다" in w.jsons[0][1]
    assert "일부러 띄운 것이니 빈 줄 수를 그대로 둔다" in w.jsons[0][1]  # 대표가 띄운 빈 줄을 퇴고가 지우지 않게
    assert len(costs) == 1


def test_copyedit_without_manuscript_stops_before_paying():
    from noriva_worker.visual import StageInputError

    w = Writer([], copyedit={})
    with pytest.raises(StageInputError):
        run_copyedit(ctx(input_bodies={}), w, "sys")
    assert w.jsons == []


def test_novel_prompts_drop_webtoon_wording():
    c = {"series": {"title": "t", "genre": "g", "format": "novel", "brief": {}}, "sources": [], "inputs": []}
    assert "말풍선" not in render_task("plot", c)
    assert "본문은 쓰지 않는다" in render_task("plot", c)
    assert "웹소설" in render_guidelines([], "novel")
    assert "말풍선 하나에 40자" in render_task("plot", {**c, "series": {**c["series"], "format": "webtoon"}})


@pytest.fixture
def store():
    try:
        s = Store(DB)
    except psycopg.OperationalError:
        pytest.skip("로컬 Postgres가 없어요")
    yield s


def _artifact(c, sid, eid, stage, status, body, inputs=()):
    return c.execute(
        "insert into artifacts (series_id, episode_id, stage, status, body, input_artifact_ids) values (%s,%s,%s,%s,%s,%s) returning id",
        (sid, eid, stage, status, Jsonb(body), Jsonb([str(i) for i in inputs])),
    ).fetchone()["id"]


def test_novel_episode_flow_on_db(store):
    c = store.conn
    sid = c.execute(
        "insert into series (slug, title, genre, brief, format) values (%s, '시험 웹소설', '오컬트·호러', %s, 'novel') returning id",
        (f"n-{uuid.uuid4().hex[:8]}", Jsonb({"tone": "", "ageRating": "15", "audience": "", "memo": ""})),
    ).fetchone()["id"]
    e1 = c.execute("insert into episodes (series_id, number) values (%s, 1) returning id", (sid,)).fetchone()["id"]
    e2 = c.execute("insert into episodes (series_id, number) values (%s, 2) returning id", (sid,)).fetchone()["id"]
    _artifact(c, sid, e1, "copyedit", "approved", {"markdown": "# 1화 소금\n\n지난 회 첫 문장.\n\n" + text_of(5000, "") + "\n\n지난 회 마지막 문장."})
    plot = _artifact(c, sid, e2, "plot", "approved", {"markdown": "# 2화 플롯"})
    chars = _artifact(c, sid, None, "characters", "approved", {"markdown": "# 인물"})
    research = _artifact(c, sid, None, "research", "approved", {"markdown": "# 고증"})

    # ⑥ 집필
    aid = _artifact(c, sid, e2, "manuscript", "generating", {}, (plot, chars, research))
    jid = c.execute("insert into jobs (type, series_id, episode_id, artifact_id) values ('manuscript', %s, %s, %s) returning id", (sid, e2, aid)).fetchone()["id"]
    w = Writer([text_of(5200, "# 2화")])
    process(store, store.claim_by_id(str(jid), "test"), Tools(writer=w), Config.from_env())
    a = c.execute("select status, body from artifacts where id=%s", (aid,)).fetchone()
    assert a["status"] == "pending_review" and a["body"]["stats"]["chars"] == 5200
    assert "지난 회 마지막 문장." in w.writes[0][1]  # 지난 회 끝부분이 들어감
    assert "지난 회 첫 문장." in w.writes[0][1]  # 끝부분만이 아니라 지난 회 본문 전체가 들어감 (중간 사실을 틀리지 않게)
    assert "웹소설" in w.writes[0][0]
    c.execute("update artifacts set status='approved' where id=%s", (aid,))

    # ⑦ 퇴고·교정
    cid = _artifact(c, sid, e2, "copyedit", "generating", {}, (aid,))
    jid = c.execute("insert into jobs (type, series_id, episode_id, artifact_id) values ('copyedit', %s, %s, %s) returning id", (sid, e2, cid)).fetchone()["id"]
    ce = {"revised": text_of(5200, "# 2화 고침"), "changes": [], "warnings": [{"kind": "banned", "quote": "x", "note": "확인 필요"}], "summary": "s"}
    w2 = Writer([], copyedit=ce)
    process(store, store.claim_by_id(str(jid), "test"), Tools(writer=w2), Config.from_env())
    b = c.execute("select status, body from artifacts where id=%s", (cid,)).fetchone()
    assert b["status"] == "pending_review"
    assert b["body"]["original"].startswith("# 2화\n") and b["body"]["markdown"].startswith("# 2화 고침")
    assert b["body"]["warnings"][0]["kind"] == "banned"
    cost = c.execute("select count(*) n from cost_ledger where series_id=%s", (sid,)).fetchone()
    assert cost["n"] >= 3  # 집필 초안 + 점검 + 교정, 호출마다 바로 기록


class TranslateWriter:
    """번역은 준비한 결과를, 다듬기 검사는 준비한 고칠 곳(fixes)을 돌려줘요. polish_error면 다듬기에서 실패해요."""

    def __init__(self, data, fixes=None, polish_error=None):
        self.data = data
        self.fixes = fixes or []
        self.polish_error = polish_error
        self.jsons = []
        self.polish = []

    def json(self, system, task, schema, effort=None, max_tokens=32000):
        if "verdict" in schema["properties"]:
            self.polish.append(task)
            if self.polish_error:
                raise self.polish_error
            return JSONResult(data={"fixes": self.fixes, "verdict": "자연스러워요"}, result=res(""))
        self.jsons.append((system, task))
        return JSONResult(data=self.data, result=res(""))


def test_translate_uses_copyedit_and_previous_glossary():
    from noriva_worker.novel import run_translate

    ko = "# 3화 소금길\n\n" + "\n\n".join(["가나다."] * 10)
    en = "# Episode 3: The Salt Road\n\n" + "\n\n".join(["Ga na da."] * 10)
    w = TranslateWriter({"english": en, "glossary": [{"ko": "연화", "en": "Yeonhwa", "note": ""}], "notes": [], "summary": "옮겼어요"})
    c = ctx(
        input_bodies={"copyedit": {"markdown": ko}},
        prev_glossary=[{"ko": "연화", "en": "Yeonhwa", "note": "주인공"}],
        banned_terms=[{"kind": "dialogue_en", "term": "suddenly"}, {"kind": "dialogue_ko", "term": "갑자기"}],
    )
    body, costs = run_translate(c, w, "sys")
    task = w.jsons[0][1]
    assert "연화 → Yeonhwa" in task and "suddenly" in task and "갑자기" not in task
    assert "문단 수 10개" in task
    assert body["kind"] == "translate" and body["markdown"] == en
    assert body["stats"] == {"words": 35, "paragraphs": 10, "ko_paragraphs": 10}
    assert body["notes"] == []
    assert len(costs) == 2  # 번역 + 다듬기 검사
    assert "L2." in task and "oppa" in task  # 호칭 현지화 규칙이 들어가요
    assert body["glossary"][0] == {"ko": "연화", "en": "Yeonhwa", "note": "주인공"}  # 지난 회 표기를 지켜요
    assert "연화 → Yeonhwa" in w.polish[0]


def test_translate_flags_missing_paragraphs_and_banned_words():
    from noriva_worker.novel import run_translate

    ko = "# 1화\n\n" + "\n\n".join(["가."] * 20)
    en = "# Episode 1\n\n" + "\n\n".join(["Suddenly, it rained."] * 10)
    w = TranslateWriter({"english": en, "glossary": [], "notes": [], "summary": ""})
    body, _ = run_translate(ctx(input_bodies={"copyedit": {"markdown": ko}}, banned_terms=[{"kind": "dialogue_en", "term": "suddenly"}]), w, "sys")
    kinds = [n["kind"] for n in body["notes"]]
    assert "length" in kinds and "banned" in kinds


def test_translate_without_copyedit_stops_before_paying():
    from noriva_worker.novel import run_translate
    from noriva_worker.visual import StageInputError

    w = TranslateWriter({})
    with pytest.raises(StageInputError):
        run_translate(ctx(input_bodies={}), w, "sys")
    assert w.jsons == []


def test_translate_polish_applies_exact_fixes_only():
    from noriva_worker.novel import run_translate

    ko = "# 1화\n\n가.\n\n나."
    en = "# Episode 1\n\nSunbae, you came.\n\nIt was raining cats."
    fixes = [
        {"id": "", "find": "Sunbae, you came.", "replace": "Minho. You made it.", "reason": "로마자 호칭"},
        {"id": "", "find": "not in text", "replace": "x", "reason": "없는 구절"},
    ]
    w = TranslateWriter({"english": en, "glossary": [], "notes": [], "summary": ""}, fixes=fixes)
    body, _ = run_translate(ctx(input_bodies={"copyedit": {"markdown": ko}}), w, "sys")
    assert "Minho. You made it." in body["markdown"] and "Sunbae" not in body["markdown"]
    assert len(body["polish"]["applied"]) == 1 and len(body["polish"]["skipped"]) == 1


def test_translate_keeps_translation_when_polish_fails_and_resumes_without_retranslating(tmp_path):
    from noriva_worker.media import LocalMedia
    from noriva_worker.novel import run_translate

    media = LocalMedia(str(tmp_path))
    ko = "# 1화\n\n가."
    en = "# Episode 1\n\nHello."
    c = ctx(input_bodies={"copyedit": {"markdown": ko}}, series={"id": "s1"}, episode={"number": 1}, artifact_id="a1")
    w = TranslateWriter({"english": en, "glossary": [], "notes": [], "summary": ""}, polish_error=RuntimeError("크레딧 부족"))
    body, costs = run_translate(c, w, "sys", media)
    assert body["markdown"] == en and "다듬기 검사를 못 했어요" in body["polish"]["error"]
    assert any("다듬기" in n["note"] for n in body["notes"]) and len(costs) == 1
    # 다시 시작하면 저장된 번역을 쓰고 번역 값은 다시 내지 않아요 (CLAUDE.md 1-1)
    w2 = TranslateWriter({"english": "# should not be used", "glossary": [], "notes": [], "summary": ""})
    body2, costs2 = run_translate(c, w2, "sys", media)
    assert w2.jsons == [] and len(w2.polish) == 1
    assert body2["markdown"] == en and len(costs2) == 2


# ── 문장 다듬기 (대표 요청 2026-12-07: 문장이 뚝뚝 끊겨 매끄럽지 않음) ──

CHOPPY = """# 1화 상여

무진은 거적을 들췄다. 얼굴이 나왔다. 박 서방이었다. 무진은 숨을 멈췄다. 손이 떨렸다. 다시 덮었다.

"검계 셋이다."

향도계는 상여 메는 사람들의 모임이었다. 무진은 그 장부를 적었다.
"""


def test_prose_metrics_finds_choppy_runs():
    from noriva_worker.novel import prose_metrics

    m = prose_metrics(CHOPPY)
    assert m["max_short_run"] >= 6 and m["short_ratio"] > 50
    assert m["hot"] and m["hot"][0].startswith("무진은 거적을")
    smooth = "# 1화\n\n무진은 거적을 들추다가, 좁은 턱과 깊은 웃음 주름을 보고서야 그가 짚신 골목의 박 서방이라는 걸 알았다."
    assert prose_metrics(smooth)["max_short_run"] == 0


def test_polish_replaces_only_exact_phrases_and_keeps_new_terms():
    prose = {
        "fixes": [
            {"find": "무진은 숨을 멈췄다. 손이 떨렸다. 다시 덮었다.", "replace": "무진은 숨을 멈춘 채, 떨리는 손으로 거적을 다시 덮었다.", "kind": "rhythm", "reason": "짧은 문장 잇기"},
            {"find": "향도계는 상여 메는 사람들의 모임이었다. ", "replace": "", "kind": "explain", "reason": "사전식 설명"},
            {"find": "원고에 없는 구절", "replace": "x", "kind": "other", "reason": "없음"},
        ],
        "terms": [
            {"term": "검계", "meaning": "조선 후기 한양 뒷골목의 비밀 무리."},
            {"term": "향도계", "meaning": "장례를 서로 돕던 모임."},
            {"term": "염", "meaning": "한 글자는 다른 말에 섞여요"},
            {"term": "포도대장", "meaning": "본문에 없는 말"},
            {"term": "검계", "meaning": "같은 말 두 번"},
        ],
        "habits": ["무진은 숨을 멈췄다"],
        "summary": "짧은 문장을 이었어요",
    }
    w = Writer([CHOPPY, CHOPPY], prose=prose)  # 짧은 원고라 분량 맞추기가 한 번 돌아요 (더 가깝지 않으면 앞 원고)
    series = {"id": "s1", "brief": {"voice": {"level": 1, "glossary": [{"term": "향도계", "meaning": "대표가 적은 뜻"}]}}}
    body, costs = run_manuscript(ctx(series=series), w, "sys", "task")
    text = body["markdown"]
    assert "떨리는 손으로 거적을 다시 덮었다" in text and "모임이었다" not in text
    assert [a["kind"] for a in body["polish"]["applied"]] == ["rhythm", "explain"]
    assert len(body["polish"]["skipped"]) == 1
    # 이미 풀이가 있는 말(향도계), 한 글자, 본문에 없는 말, 같은 말은 빼요
    assert body["terms"] == [{"term": "검계", "meaning": "조선 후기 한양 뒷골목의 비밀 무리."}]
    assert body["habits"] == ["무진은 숨을 멈췄다"]
    assert body["polish"]["after"]["max_short_run"] < body["polish"]["before"]["max_short_run"]
    assert len(costs) == 4  # 초안 + 점검 + 분량 맞추기 + 문장 다듬기
    # 다듬기 과제에 리듬 지표, 걸리는 문단, 이미 풀이가 있는 말이 들어가요
    task = w.polish[0]
    assert "짧은 문장 최대" in task and "무진은 거적을" in task and "향도계" in task.split("## 이미 풀이가 있는 말")[1]


def test_polish_failure_keeps_manuscript_and_resume_skips_writing(tmp_path):
    from noriva_worker.media import LocalMedia

    media = LocalMedia(str(tmp_path))
    c = ctx(series={"id": "s1"}, episode={"number": 2}, artifact_id="a1")
    w = Writer([text_of(5200)], prose_error=RuntimeError("크레딧 부족"))
    body, costs = run_manuscript(c, w, "sys", "task", media)
    assert body["markdown"] == text_of(5200) and "문장 다듬기를 못 했어요" in body["polish"]["error"]
    assert len(costs) == 2
    # 다시 시작하면 저장된 원고로 다듬기만 해요. 초안·점검 값은 다시 내지 않아요 (CLAUDE.md 1-1, 1-7)
    w2 = Writer([])
    body2, costs2 = run_manuscript(c, w2, "sys", "task", media)
    assert w2.writes == [] and w2.jsons == [] and len(w2.polish) == 1
    assert body2["markdown"] == text_of(5200) and len(costs2) == 3


def test_manuscript_task_has_rhythm_rules_and_previous_habits():
    c = {"series": {"title": "t", "genre": "미스터리·스릴러", "format": "novel", "brief": {"voice": {"level": 1}}}, "sources": [], "inputs": [], "habits": ["무진의 눈은 손부터 갔다"]}
    t = render_task("manuscript", c)
    assert "## 문장 리듬" in t and "4개 넘게 연달아" in t and "무진의 눈은 손부터 갔다" in t
    assert "문장을 잘게 잘라서 쉽게 만들지 않는다" in t
    assert "## 문장 리듬" not in render_task("plot", c)


def test_terms_hidden_inside_other_words_or_deleted_by_owner_are_not_added():
    text = "김은 이래 쎄빠지게 나는데. 전조등이 켜졌다. 향도계가 모였다."
    raw = [{"term": "지게", "meaning": "짐 도구"}, {"term": "조등", "meaning": "초상집 등"}, {"term": "향도계", "meaning": "상여 모임"}]
    assert [t["term"] for t in clean_terms(raw, text, [])] == ["향도계"]
    known = known_terms({"series": {"brief": {"glossHidden": [{"term": "향도계", "meaning": ""}]}}}, text)
    assert clean_terms(raw, text, known) == []


def test_glossary_terms_added_once_and_owner_edits_kept(store):
    c = store.conn
    voice = {"level": 3, "glossary": [{"term": "향도계", "meaning": "대표가 적은 뜻"}]}
    sid = c.execute(
        "insert into series (slug, title, genre, brief, format) values (%s, '용어 시험', '미스터리·스릴러', %s, 'novel') returning id",
        (f"g-{uuid.uuid4().hex[:8]}", Jsonb({"voice": voice})),
    ).fetchone()["id"]
    added = store.add_glossary_terms(sid, [{"term": "향도계", "meaning": "덮어쓰면 안 돼요"}, {"term": "검계", "meaning": "비밀 무리"}])
    assert added == ["검계"]
    v = c.execute("select brief from series where id=%s", (sid,)).fetchone()["brief"]["voice"]
    assert v["glossary"] == [{"term": "향도계", "meaning": "대표가 적은 뜻"}, {"term": "검계", "meaning": "비밀 무리"}]
    assert v["level"] == 3 and v["glossaryAutoSeen"] == ["검계"]
    # 대표가 지운 자동 용어는 다시 넣지 않아요
    c.execute("update series set brief = jsonb_set(brief, '{voice,glossary}', %s) where id=%s", (Jsonb([{"term": "향도계", "meaning": "대표가 적은 뜻"}]), sid))
    assert store.add_glossary_terms(sid, [{"term": "검계", "meaning": "비밀 무리"}]) == []
    # 회차 화면에서 지운 말(glossHidden)도 다시 넣지 않아요
    c.execute("update series set brief = brief || %s where id=%s", (Jsonb({"glossHidden": [{"term": "상두꾼", "meaning": ""}]}), sid))
    assert store.add_glossary_terms(sid, [{"term": "상두꾼", "meaning": "x"}]) == []
    # 문체 프로필이 없는 작품은 건드리지 않아요
    sid2 = c.execute(
        "insert into series (slug, title, genre, brief, format) values (%s, '프로필 없음', '로맨스', '{}', 'novel') returning id", (f"g-{uuid.uuid4().hex[:8]}",)
    ).fetchone()["id"]
    assert store.add_glossary_terms(sid2, [{"term": "검계", "meaning": "x"}]) == []

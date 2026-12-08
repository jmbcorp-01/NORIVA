"""장르가 분위기를 정하는지: 로맨스·코믹 작품이 뿌리 소재(귀신·무속)에 끌려 호러로 흐르지 않게 하는 장치들. 키나 비용이 들지 않아요."""

from noriva_worker.genre import genre_block, genre_rule, is_horror, mood_of
from noriva_worker.llm import JSONResult, LLMResult
from noriva_worker.prompts import render_task
from noriva_worker.series_meta import run_series_meta
from noriva_worker.textcheck import _extra, rules_for
from noriva_worker.voice import hard_words_for, render_voice


def series(genre="사극 로맨스", fmt="novel", tone="설레고 애틋하게", voice=None):
    brief = {"tone": tone, "ageRating": "15", "audience": "", "memo": ""}
    if voice:
        brief["voice"] = voice
    return {"id": "s1", "title": "달빛 혼례", "title_en": "", "genre": genre, "format": fmt, "brief": brief}


def ctx(**kw):
    c = {"series": series(), "sources": [], "inputs": [], "guidelines": [], "payload": {}}
    c.update(kw)
    return c


def test_genre_block_keeps_romance_away_from_horror():
    t = genre_block(series())
    assert "장르와 분위기" in t and "사극 로맨스" in t and "설렘" in t
    assert "설레고 애틋하게" in t  # 대표가 정한 톤
    assert "장르를 바꾸지 않는다" in t and "무서운 이야기" in t
    # 호러 작품에는 공포를 막는 문장을 넣지 않아요
    h = genre_block(series("오컬트·호러", tone="정적인 공포"))
    assert "공포" in h and "장르를 바꾸지 않는다" not in h
    assert genre_block(series("")) == ""


def test_genre_names_typed_by_owner_map_to_nearest():
    assert is_horror("오컬트·호러") and is_horror("학원 괴담") and not is_horror("사극 로맨스")
    assert "설렘" in mood_of("로맨스 판타지")[0]
    assert "웃음" in mood_of("일상 개그")[0]


def test_every_text_stage_task_carries_genre_block():
    for stage in ("concept", "story", "characters", "plot", "manuscript"):
        assert "## 장르와 분위기" in render_task(stage, ctx()), stage
    # 웹툰도 같아요 (모든 작품에 적용)
    assert "## 장르와 분위기" in render_task("plot", ctx(series=series(fmt="webtoon")))


def test_genre_rule_is_checked_as_major_on_text_stages():
    codes = [c for c, _ in rules_for("manuscript", ctx())]
    assert "GN-1" in codes
    assert "GN-1" in [c for c, _ in rules_for("concept", ctx())]
    # 호러 작품, 그림 단계에는 넣지 않아요
    assert "GN-1" not in [c for c, _ in rules_for("manuscript", ctx(series=series("오컬트·호러")))]
    assert "GN-1" not in [c for c, _ in rules_for("storyboard", ctx(series=series(fmt="webtoon")))]
    assert genre_rule(series("오컬트·호러")) == []


def test_genre_rule_alone_does_not_add_inputs_to_check():
    # 장르 규칙만 있는 단계(스토리)는 점검에 앞 단계를 다시 붙이지 않아 점검 비용이 늘지 않아요
    c = ctx(inputs=[("기획안", "아주 긴 기획안 " * 50)])
    e = _extra("story", c)
    assert "GN-1" in e and "아주 긴 기획안" not in e
    # 앞 단계와 대조하는 규칙(NV-1)이 있는 집필은 그대로 붙여요
    assert "아주 긴 기획안" in _extra("manuscript", c)


def test_hard_word_list_has_no_occult_words_for_non_horror():
    romance = hard_words_for(2, 30, "사극 로맨스")
    assert romance and all(w["kind"] != "occult" for w in romance)
    horror = hard_words_for(2, 30, "오컬트·호러")
    kinds = {w["kind"] for w in horror}
    # 호러에도 무속 말만 가득하지 않게 종류를 번갈아 골라요
    assert "occult" in kinds and len(kinds) > 1
    voice = {"style": "plain", "level": 2}
    assert "원한 품은 귀신" not in render_voice(voice, "novel", "manuscript", genre="사극 로맨스")


def _r():
    return LLMResult(text="", model="claude-opus-5-5", usage={"input_tokens": 10, "output_tokens": 10}, cost_usd=0.01)


META = {"title": "달빛 혼례", "titleEn": "Moonlit Vows", "logline": "소개 글이다", "loglineEn": "Intro",
        "rootNote": "이 작품은 조선 후기 소설 장화홍련전에 대한 모티브를 가지고 재해석한 것이다.", "rootNoteEn": "Roots"}


class Meta:
    def __init__(self, polish=None, fail=False):
        self.calls = []
        self.polish = polish
        self.fail = fail

    def json(self, system, task, schema, images=None, effort=None, max_tokens=32000):
        self.calls.append((system, task, effort))
        if "rootNoteEn" in schema["properties"]:
            return JSONResult(data=dict(META), result=_r())
        if self.fail:
            raise RuntimeError("일시 오류")
        return JSONResult(data=self.polish, result=_r())


def meta_ctx():
    return {"series": series(), "sources": [{"name": "장화홍련", "summary": "원혼 이야기"}], "inputs": [("기획안", "# 달빛 혼례")]}


def test_series_meta_polishes_korean_root_note():
    m = Meta(polish={"logline": "소개 글이다.", "rootNote": "조선 후기 소설 장화홍련전을 바탕으로 새로 쓴 이야기다.", "changes": "번역투"})
    values, costs = run_series_meta(meta_ctx(), m)
    assert values["rootNote"] == "조선 후기 소설 장화홍련전을 바탕으로 새로 쓴 이야기다."
    assert values["titleEn"] == "Moonlit Vows" and values["rootNoteEn"] == "Roots"  # 영어·제목은 그대로
    assert len(costs) == 2  # 쓰기 + 다듬기 비용 모두 장부에
    # 처음 쓰기에도 장르와 한국어 문장 기준이 들어가요
    system, task, _ = m.calls[0]
    assert "번역투" in system and "## 장르와 분위기" in task
    assert m.calls[1][2] == "low"


def test_series_meta_keeps_first_result_when_polish_fails():
    values, costs = run_series_meta(meta_ctx(), Meta(fail=True))
    assert values["rootNote"] == META["rootNote"] and len(costs) == 1


def test_series_meta_ignores_polish_that_drops_meaning():
    values, _ = run_series_meta(meta_ctx(), Meta(polish={"logline": "", "rootNote": "짧다.", "changes": ""}))
    assert values["rootNote"] == META["rootNote"] and values["logline"] == "소개 글이다"


def test_romance_and_comic_get_a_genre_core_question_not_a_thriller_engine():
    # 2026-12-08: 로맨스·코믹이 '저주 풀기, 목숨 구하기'를 중심으로 스릴러처럼 흘렀어요
    r = genre_block(series())
    assert "중심 질문" in r and "마음을 확인" in r
    assert "미스터리·스릴러다" in r and "목숨이 걸린 위협" in r
    assert "설렘" in r.split("회차 끝(절단)")[1]
    c = genre_block(series("코믹", tone="유쾌하게"))
    assert "중심 질문" in c and "수습" in c and "펀치라인" in c and "목숨이 걸린 위협" in c
    # 대표가 적은 장르 이름도 가까운 장르로 맞춰요
    assert "마음을 확인" in genre_block(series("현대 로맨스"))
    # 스릴러·무협은 사건과 위협이 장르의 재미라 막지 않아요
    for g in ("미스터리·스릴러", "무협·액션", "오컬트·호러"):
        assert "목숨이 걸린 위협" not in genre_block(series(g)), g


def test_genre_core_rule_gn2_is_checked_for_romance_and_comic_only():
    assert [c for c, _ in genre_rule(series())] == ["GN-1", "GN-2"]
    assert [c for c, _ in genre_rule(series("코믹"))] == ["GN-1", "GN-2"]
    assert "스릴러" in genre_rule(series())[0][1]
    assert [c for c, _ in genre_rule(series("미스터리·스릴러"))] == ["GN-1"]
    assert "스릴러" not in genre_rule(series("무협·액션"))[0][1]
    # 다음 부 설계도 장르 점검을 받아요
    assert "GN-2" in [c for c, _ in rules_for("part", ctx())]


def test_concept_task_asks_for_a_core_question_from_the_genre():
    for fmt in ("novel", "webtoon"):
        t = render_task("concept", ctx(series=series(fmt=fmt)))
        assert "중심 질문" in t and "두 사람을 엮는 장치" in t


def test_every_listed_genre_has_a_core_question():
    # 모든 장르가 뿌리를 장르에 맞게 각색하도록 중심 질문을 가져요
    from noriva_worker.genre import GENRE_CORE, GENRE_MOOD

    assert set(GENRE_CORE) == set(GENRE_MOOD)
    for g in GENRE_MOOD:
        assert "이 작품의 중심 질문" in genre_block(series(g)), g

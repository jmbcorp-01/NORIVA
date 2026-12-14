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
        # 스튜디오가 안별 카드로 나눠 하나를 골라 확정할 수 있게 제목 모양을 고정해요
        assert "'## 기획안 A: 제목'" in t and "## 추천안" in t


def test_every_listed_genre_has_a_core_question():
    # 모든 장르가 뿌리를 장르에 맞게 각색하도록 중심 질문을 가져요
    from noriva_worker.genre import GENRE_CORE, GENRE_MOOD

    assert set(GENRE_CORE) == set(GENRE_MOOD)
    for g in GENRE_MOOD:
        assert "이 작품의 중심 질문" in genre_block(series(g)), g


# ── 2026-12-12: 장르 8개 추가와 태그 ──
import re
from pathlib import Path

from noriva_worker.genre import GENRE_CORE, GENRE_MOOD, TAG_RULES, core_of, not_thriller, tags_of
from noriva_worker.promo import GENRE_MOODS
from noriva_worker.scout import _organize_task

_WEB = Path(__file__).resolve().parents[2] / "web" / "src" / "lib"


def _web_genres() -> list[str]:
    body = re.search(r"export const GENRES = \[(.*?)\];", (_WEB / "labels.ts").read_text(encoding="utf-8"), re.S).group(1)
    return re.findall(r'"([^"]+)"', body)


def _web_tags() -> list[str]:
    body = re.search(r"export const TAGS[^=]*= \[(.*?)\n\];", (_WEB / "labels.ts").read_text(encoding="utf-8"), re.S).group(1)
    return re.findall(r'key: "([^"]+)"', body)


def test_every_studio_genre_has_mood_core_and_promo_mood():
    genres = _web_genres()
    assert len(genres) == 15 and "로맨틱 코미디" in genres and "일상·힐링" in genres
    for g in genres:
        assert GENRE_MOOD[g][0], g
        assert GENRE_CORE[g][0] and GENRE_CORE[g][1], g
        assert GENRE_MOODS[g], g
    # 웹 promo.ts와 작업기 promo.py의 장르별 예고편 분위기가 같아요
    web = (_WEB / "promo.ts").read_text(encoding="utf-8")
    for g, moods in GENRE_MOODS.items():
        line = re.search(rf'^\s*(?:"{re.escape(g)}"|{re.escape(g)}): \[(.*?)\],', web, re.M)
        assert line, g
        assert re.findall(r'"(\w+)"', line.group(1)) == moods, g


def test_web_tags_match_worker_tag_rules():
    assert _web_tags() == list(TAG_RULES)


def test_new_romance_like_genres_are_kept_away_from_thriller():
    for g in ("로맨스", "로맨틱 코미디", "로맨스 판타지", "일상·힐링"):
        assert not_thriller(g), g
        assert "GN-2" in [c for c, _ in genre_rule(series(g))], g
        assert "목숨이 걸린 위협" in genre_block(series(g)), g
    for g in ("드라마", "판타지·신화", "헌터·성장 판타지", "대체역사"):
        assert not not_thriller(g), g
        assert "GN-1" in [c for c, _ in genre_rule(series(g))]
        assert core_of(g)[0] in genre_block(series(g))


def test_owner_typed_genre_names_map_to_new_genres():
    assert core_of("로판") == GENRE_CORE["로맨스 판타지"]
    assert core_of("오피스 로코") == GENRE_CORE["로맨틱 코미디"]
    assert core_of("현대 로맨스") == GENRE_CORE["로맨스"]
    assert core_of("궁중 사극 로맨스") == GENRE_CORE["사극 로맨스"]
    assert core_of("힐링물") == GENRE_CORE["일상·힐링"]
    assert core_of("헌터물") == GENRE_CORE["헌터·성장 판타지"]
    assert "웃음" in mood_of("일상 개그")[0]  # 개그가 먼저


def _tagged(tags, genre="로맨틱 코미디"):
    s = series(genre)
    s["tags"] = tags
    return s


def test_tags_add_story_setup_to_every_text_stage():
    s = _tagged(["contract_marriage", "revenge"])
    t = genre_block(s)
    assert "## 태그 (이야기 설정)" in t and "계약결혼" in t and "복수" in t
    # 태그가 장르를 바꾸지 않는다고 분명히 적어요
    assert "분위기와 중심 질문은 위 장르를 따르고" in t
    for stage in ("concept", "story", "characters", "plot", "manuscript"):
        assert "## 태그 (이야기 설정)" in render_task(stage, ctx(series=s)), stage
    assert "## 태그 (이야기 설정)" in render_task("plot", ctx(series={**s, "format": "webtoon"}))


def test_no_tags_keeps_old_prompts_unchanged():
    # 태그가 없는 예전 작품은 과제 문장이 그대로예요 (태그 열이 없던 행도)
    assert "## 태그" not in genre_block(series("사극 로맨스"))
    assert "## 태그" not in genre_block(_tagged([]))
    assert genre_block(_tagged([])) == genre_block(series("로맨틱 코미디"))


def test_unknown_or_too_many_tags_are_dropped():
    assert tags_of(_tagged(["hack", "regression", "regression", "school", "academy", "system"])) == ["regression", "school", "academy"]
    assert tags_of(_tagged("regression")) == []
    assert tags_of(None) == []


def test_scout_candidates_use_studio_genre_names():
    from noriva_worker.llm import ResearchResult

    task = _organize_task(ResearchResult(text="조사 글", links=[], searches=0, results=[]), 8)
    for g in _web_genres():
        assert g in task, g


def test_owner_checks_format_on_text_stages_only():
    """'대표 확인' 질문은 맨 끝 한 곳에 '질문 / 추천' 모양으로 (스튜디오가 답 칸을 만들어요). 본문만 쓰는 집필·기획안 고르기에는 안 붙여요."""
    for stage in ("story", "characters", "plot"):
        t = render_task(stage, ctx())
        assert "'## 대표 확인'" in t and "/ 추천:" in t and "본문은 이미 추천대로" in t, stage
    assert "/ 추천:" in render_task("storyboard", ctx(series=series(fmt="webtoon")))
    for stage in ("concept", "manuscript"):
        assert "## 대표 확인 쓰는 법" not in render_task(stage, ctx()), stage

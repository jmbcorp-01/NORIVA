"""영어판 공통 도구: 금지 표현 세기, 용어집 잇기, 다듬기 적용. 키나 비용이 들지 않아요."""

from noriva_worker.english import apply_line_fixes, apply_text_fixes, banned_hits, glossary_text, merge_glossary


def test_banned_hits_ignores_case_and_curly_quotes():
    assert banned_hits("I Couldn’t help but smile.", ["I couldn't help but", "a testament to"]) == ["I couldn't help but"]


def test_merge_glossary_keeps_previous_spelling_and_skips_old_shape():
    prev = [{"ko": "연화", "en": "Yeonhwa", "note": "주인공"}, {"term": "굿", "note": "옛 모양"}]
    new = [{"ko": "연화", "en": "Yeon-hwa", "note": ""}, {"ko": "선배", "en": "(이름으로 부름)", "note": ""}]
    out = merge_glossary(prev, new)
    assert out == [{"ko": "연화", "en": "Yeonhwa", "note": "주인공"}, {"ko": "선배", "en": "(이름으로 부름)", "note": ""}]
    assert "연화 → Yeonhwa (주인공)" in glossary_text(out)
    assert glossary_text([]) == ""


def test_apply_text_fixes_needs_unique_match():
    text, applied, skipped = apply_text_fixes("Oppa! Oppa!", [{"find": "Oppa!", "replace": "Jun!", "reason": ""}])
    assert text == "Oppa! Oppa!" and not applied and len(skipped) == 1


def test_apply_line_fixes_limits_length_and_ids():
    en = {"1-0": "Hi."}
    out, applied = apply_line_fixes(en, [{"id": "1-0", "replace": "word " * 26, "reason": ""}, {"id": "x", "replace": "Yo.", "reason": ""}])
    assert out == en and applied == []

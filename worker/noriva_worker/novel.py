"""웹소설 회차 단계 (docs/07): ⑥ 집필, ⑦ 퇴고·교정, ⑧ 영어판.

집필은 글 단계 공통 흐름(초안 → 지침 점검 → 한 번 고쳐 쓰기)을 쓰고, 분량이 기준을 벗어나면 분량만 맞춰 한 번 더 고쳐 써요.
퇴고·교정은 본문을 고친 결과와 고친 곳 목록을 함께 받아요. 금지 소재는 고치지 않고 경고로 올려 대표가 판단해요.
"""

from __future__ import annotations

import re
from typing import Any

from .llm import TruncatedError
from .english import LOCALIZE_RULES, POLISH_SCHEMA, apply_text_fixes, banned_hits, banned_terms_en, glossary_text, load_json, merge_glossary, polish_task, save_json
from .textcheck import write_checked
from .visual import StageInputError, _arr, _obj, _report
from .voice import LEVELS, analyze, clamp_level, render_voice, voice_of

# 한 회 분량 (공백 포함, 줄바꿈과 제목 줄 제외)
TARGET_MIN, TARGET_MAX = 5000, 5500
HARD_MIN, HARD_MAX = 4500, 6500
READ_CHARS_PER_MIN = 650  # 한국어 웹소설 평균 읽기 속도 어림값

_STR = {"type": "string"}

_NOISE = re.compile(r"^\s*(#.*|\*\s*\*\s*\*|-{3,}|={3,})\s*$")


def body_lines(text: str) -> list[str]:
    """제목(#), 장면 구분선을 뺀 본문 줄"""
    return [ln for ln in (text or "").splitlines() if ln.strip() and not _NOISE.match(ln)]


def char_count(text: str) -> int:
    """공백 포함 글자 수 (줄바꿈, 제목 줄, 장면 구분선 제외)"""
    return sum(len(ln.strip()) for ln in body_lines(text))


def stats(text: str) -> dict[str, Any]:
    n = char_count(text)
    no_space = sum(len(re.sub(r"\s", "", ln)) for ln in body_lines(text))
    return {
        "chars": n,
        "chars_no_space": no_space,
        "read_minutes": max(1, round(n / READ_CHARS_PER_MIN)),
        "in_range": HARD_MIN <= n <= HARD_MAX,
    }


LENGTH_NOTE = """

## 직전 원고
{draft}

## 분량 고치기 (이것만 고쳐라)
직전 원고는 공백 포함 {chars}자다(줄바꿈·제목 제외). 한 회는 {lo}~{hi}자여야 한다.
{how} 사건, 장면 순서, 대사의 뜻, 절단은 그대로 두고 완성본 전체를 다시 써라."""


def run_manuscript(ctx: dict[str, Any], writer: Any, system: str, task: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    body, costs = write_checked("manuscript", ctx, writer, system, task)
    st = stats(body["markdown"])
    body["length_fixed"] = False
    if not st["in_range"]:
        _report(ctx, f"분량 맞추는 중 ({st['chars']}자)")
        how = (
            "장면 안의 감각 묘사, 인물의 반응, 대사 사이의 행동을 늘려라. 새 사건은 넣지 마라."
            if st["chars"] < HARD_MIN
            else "반복 설명과 늘어지는 묘사를 줄여라. 장면은 빼지 마라."
        )
        try:
            r = writer.write(system, task + LENGTH_NOTE.format(draft=body["markdown"], chars=st["chars"], lo=TARGET_MIN, hi=TARGET_MAX, how=how))
        except TruncatedError as e:
            # 분량 맞추기가 비면 앞 원고를 그대로 써요 (쓴 비용은 장부에 남겨요)
            r = None
            if e.result is not None:
                costs.append(e.result.cost_entry())
        if r is not None:
            costs.append(r.cost_entry())
        if r is not None and r.text.strip():
            fixed = stats(r.text)
            # 고친 쪽이 기준에 더 가까울 때만 바꿔요
            if abs(fixed["chars"] - (TARGET_MIN + TARGET_MAX) / 2) < abs(st["chars"] - (TARGET_MIN + TARGET_MAX) / 2):
                body["markdown"] = r.text
                body["length_fixed"] = True
                st = fixed
    body["stats"] = st
    voice = voice_of(ctx.get("series"))
    if voice:
        body["voice"] = analyze(body["markdown"], voice["level"])
    return body, costs


REWRITE_TASK = """# 과제: ⑥ 집필 — 난이도 맞춰 다시 쓰기

아래 '원고'를 어휘 난이도 {label}에 맞게 다시 써라. 줄거리, 사건과 장면 순서, 대사의 뜻, 인물 말투, 절단은 그대로 둔다.
바꾸는 것은 문장 길이와 어휘뿐이다.
- 문장 길이: 평균 {avg}자 안팎, 한 문장 {max_len}자를 넘기지 않는다. 긴 문장은 나누고, 너무 짧게 끊긴 문장은 이어도 된다
- 한자어: {hanja}
- 전문용어·고어: {jargon}
- 지금 원고의 어림 난이도: {score}단계 (평균 문장 {cur_avg}자, 목표보다 어려운 말 {hard})
- 분량은 원고와 비슷하게(±10%). 첫 줄 '# 회차 제목'을 그대로 두고, 본문만 쓴다. 설명이나 메모는 쓰지 마라.
{voice}
## 원고
{draft}
{instruction}"""


def run_rewrite(ctx: dict[str, Any], writer: Any, system: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """승인 전·후의 집필 원고를 고른 난이도로 다시 써요. 쓰기 한 번만 들고(약 $0.2~0.4), 플롯은 다시 만들지 않아요."""
    payload = ctx.get("payload") or {}
    level = clamp_level(payload.get("rewrite_level"))
    base = ctx.get("previous_body") or {}
    draft = base.get("markdown") if isinstance(base, dict) else None
    if not isinstance(draft, str) or not draft.strip():
        raise StageInputError("다시 쓸 집필 원고를 찾지 못했어요. ⑥ 집필을 먼저 만들어 주세요.")
    L = LEVELS[level]
    before = analyze(draft, level)
    voice = voice_of(ctx.get("series"))
    task = REWRITE_TASK.format(
        label=L["label"],
        avg=L["avgSentence"],
        max_len=L["maxSentence"],
        hanja=L["hanja"],
        jargon=L["jargon"],
        score=before["score"],
        cur_avg=before["avg_sentence"],
        hard=", ".join(f"{w['word']}→{w['easy']}" for w in before["hard_words"][:20]) or "없음",
        voice=render_voice({**voice, "level": level} if voice else None, "novel", "manuscript", genre=(ctx.get("series") or {}).get("genre")),
        draft=draft,
        instruction=f"\n## 대표의 추가 지시 (가장 우선)\n{ctx['instruction']}\n" if ctx.get("instruction") else "",
    )
    _report(ctx, f"{L['label']}로 다시 쓰는 중")
    r = writer.write(system, task)
    costs = [r.cost_entry()]
    text = r.text.strip()
    if not text:
        raise StageInputError("다시 쓴 원고가 비어 있어요. 잠시 뒤 다시 눌러 주세요.")
    body = {
        "stage": "manuscript",
        "markdown": text,
        "stats": stats(text),
        "length_fixed": False,
        "voice": analyze(text, level),
        "rewrite": {"level": level, "before": before, "base_stats": stats(draft)},
    }
    return body, costs


CHANGE_KINDS = ["spelling", "style", "length", "repetition", "continuity", "other"]
WARNING_KINDS = ["banned", "sensitivity", "continuity", "length"]

COPYEDIT_SCHEMA = _obj(
    {
        "revised": _STR,
        "changes": _arr(_obj({"before": _STR, "after": _STR, "reason": _STR, "kind": {"type": "string", "enum": CHANGE_KINDS}})),
        "warnings": _arr(_obj({"kind": {"type": "string", "enum": WARNING_KINDS}, "quote": _STR, "note": _STR})),
        "summary": _STR,
    }
)

COPYEDIT_TASK = """# 과제: ⑦ 퇴고·교정

아래 '원고'를 퇴고·교정하라. 작가의 문체, 줄거리, 사건 순서, 대사의 뜻은 바꾸지 않는다. 틀린 것과 읽기 불편한 것만 최소한으로 고친다.

검사할 것
1. 맞춤법, 띄어쓰기, 문장 부호 (대사 속 의도된 구어·사투리는 그대로)
2. 문체: 번역투, AI 문체, 단조로운 끝맺음, 너무 긴 문단(모바일 기준 1~4문장)
3. 분량: 공백 포함 {lo}~{hi}자 (지금 {chars}자). 교정으로 크게 늘리거나 줄이지 않는다
4. 반복: 가까이에서 되풀이되는 단어·어미·문장 구조
5. 설정 충돌: 인물 이름·호칭·존댓말·나이·시간 순서·세계 규칙이 '승인된 앞 단계'와 앞 회차에 맞는지
6. 금지 소재(B-1~B-5)와 민감 사항(X-1~X-6): 고치지 말고 warnings에 원문 그대로 인용해 올린다
{banned}{voice}
출력
- revised: 고친 본문 전체 (첫 줄 회차 제목 포함, 원고와 같은 형식)
- changes: 고친 곳마다 before(원문 그대로 한 문장 이내), after, reason(한 문장), kind. 많아야 60개, 중요한 것부터
- warnings: 대표가 판단해야 할 것 (금지 소재, 민감 사항, 고칠 수 없는 설정 충돌, 분량)
- summary: 대표에게 보여줄 한두 문장

## 원고
{draft}
{inputs}{instruction}"""


def run_copyedit(ctx: dict[str, Any], writer: Any, system: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    src = (ctx.get("input_bodies") or {}).get("manuscript") or {}
    draft = src.get("markdown") if isinstance(src, dict) else None
    if not isinstance(draft, str) or not draft.strip():
        raise StageInputError("승인된 ⑥ 집필 원고가 없어요. ⑥ 집필을 먼저 승인해 주세요.")
    before = stats(draft)
    voice = voice_of(ctx.get("series"))
    banned = [t["term"] for t in ctx.get("banned_terms") or [] if t.get("kind") == "dialogue_ko"]
    inputs = "".join(f"\n## 승인된 앞 단계: {label}\n{text}\n" for label, text in ctx.get("inputs") or [] if label != "집필 원고")
    task = COPYEDIT_TASK.format(
        lo=TARGET_MIN,
        hi=TARGET_MAX,
        chars=before["chars"],
        banned=("7. 금지 표현: " + "; ".join(banned) + "\n") if banned else "",
        voice=(
            "8. 문체·난이도: 아래 '문체·난이도' 절에 맞지 않는 문장(너무 긴 문장, 목표보다 어려운 말, 말투 카드와 다른 대사)을 고친다. kind는 style\n"
            + render_voice(voice, "novel", "copyedit", genre=(ctx.get("series") or {}).get("genre"))
            + "\n"
        )
        if voice
        else "",
        draft=draft,
        inputs=inputs,
        instruction=f"\n## 대표의 추가 지시 (가장 우선)\n{ctx['instruction']}\n" if ctx.get("instruction") else "",
    )
    _report(ctx, "퇴고·교정 중")
    r = writer.json(system, task, COPYEDIT_SCHEMA, max_tokens=32000)
    data = r.data
    revised = (data.get("revised") or "").strip() or draft
    after = stats(revised)
    warnings = list(data.get("warnings") or [])
    if not after["in_range"]:
        warnings.append({"kind": "length", "quote": "", "note": f"분량이 {after['chars']}자예요. 기준은 {HARD_MIN}~{HARD_MAX}자예요. ⑥ 집필을 다시 생성하는 걸 권해요."})
    body = {
        "stage": "copyedit",
        "kind": "copyedit",
        "markdown": revised,
        "original": draft,
        "changes": data.get("changes") or [],
        "warnings": warnings,
        "summary": data.get("summary") or "",
        "stats": after,
        "stats_before": before,
    }
    if voice:
        body["voice"] = analyze(revised, voice["level"])
    return body, [r.result.cost_entry()]


# ── ⑧ 영어판 ──

NOTE_KINDS = ["meaning", "culture", "banned", "name", "length"]

TRANSLATE_SCHEMA = _obj(
    {
        "english": _STR,
        "glossary": _arr(_obj({"ko": _STR, "en": _STR, "note": _STR})),
        "notes": _arr(_obj({"kind": {"type": "string", "enum": NOTE_KINDS}, "quote": _STR, "note": _STR})),
        "summary": _STR,
    }
)

TRANSLATE_TASK = """# 과제: ⑧ 영어판

아래 '퇴고본'(승인된 한국어 웹소설 회차)을 미국 독자가 읽는 영어 웹소설 문장으로 옮겨라.
위 지침 중 말풍선·효과음에 관한 규칙(말풍선 길이, 효과음)은 웹소설에 해당하지 않는다. 직역 금지, 인물 말투, 존댓말·반말의 거리감, 문화 용어 풀이 규칙은 그대로 따른다.

옮기는 기준
1. 줄거리, 사건 순서, 대사의 뜻, 회차 끝 절단(다음 화가 궁금한 마지막 문단)을 그대로 살린다. 내용을 더하거나 빼지 않는다
2. 문단은 한국어판과 1:1로 맞춘다 (문단 수 {ko_paragraphs}개, 장면 구분선 '* * *'도 같은 자리에)
3. 첫 줄은 회차 제목: '# ' 뒤에 영어 제목 (예: # Episode 3: The Salt Road)
4. 인물 이름은 로마자로 쓰고 바꾸지 않는다. 아래 '지난 회 용어집'이 있으면 이름·호칭·용어를 반드시 그대로 쓴다
5. 한국 문화 용어(굿, 구미호, 도깨비 등)는 처음 나올 때 문장 안에서 짧게 풀어 준다. 각주는 쓰지 않는다
6. 모바일에서 읽기 좋게 한 문단 1~4문장
{banned}
{rules}

출력
- english: 영어 본문 전체 (마크다운, 첫 줄 제목, 문단 사이 빈 줄)
- glossary: 이번 회에 나온 인물 이름, 호칭(어떻게 옮겼는지. 예: 선배 → 이름으로 부름), 고유 용어의 한국어 → 영어 (지난 회 용어집 항목도 포함해서 이어 쓴다)
- notes: 대표가 확인할 것만. meaning(옮기며 뜻이 조금 바뀐 곳), culture(풀이한 문화 용어), name(새로 정한 이름 표기), banned(금지 표현이 원문에 있어 옮기기 곤란한 곳). quote는 한국어 원문 한 문장 이내
- summary: 대표에게 보여줄 한두 문장 (한국어)
{glossary}
## 퇴고본
{source}
{inputs}{instruction}"""


def _paragraphs(text: str) -> list[str]:
    """제목 줄을 뺀 문단 (빈 줄로 나눈 덩어리, 장면 구분선 포함)"""
    out = []
    for block in re.split(r"\n\s*\n", text or ""):
        b = block.strip()
        if b and not b.startswith("#"):
            out.append(b)
    return out


def run_translate(ctx: dict[str, Any], writer: Any, system: str, media: Any = None) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    src = (ctx.get("input_bodies") or {}).get("copyedit") or {}
    source = src.get("markdown") if isinstance(src, dict) else None
    # 돈을 쓰기 전에 막아요 (CLAUDE.md 1-5): 승인된 퇴고본이 없으면 부르지 않아요
    if not isinstance(source, str) or not source.strip():
        raise StageInputError("승인된 ⑦ 퇴고본이 없어요. ⑦ 퇴고·교정을 먼저 승인해 주세요.")
    ko_paras = _paragraphs(source)
    banned = banned_terms_en(ctx)
    prev_glossary = ctx.get("prev_glossary") or []
    # 번역과 다듬기는 따로 돈이 들어요. 번역이 끝나면 바로 저장하고, 다시 시작하면 저장된 번역을 써요 (CLAUDE.md 1-1)
    ep = (ctx.get("episode") or {}).get("number") or 0
    ck = f"series/{(ctx.get('series') or {}).get('id', 'x')}/ep{ep:03d}/translate/{ctx.get('artifact_id', 'x')}/_progress"
    saved = load_json(media, f"{ck}/draft.json")
    costs: list[dict[str, Any]] = []
    if saved and saved.get("data", {}).get("english"):
        data, costs = saved["data"], list(saved.get("costs") or [])
    else:
        inputs = "".join(f"\n## 참고: {label}\n{text}\n" for label, text in ctx.get("inputs") or [] if label != "퇴고본")
        task = TRANSLATE_TASK.format(
            ko_paragraphs=len(ko_paras),
            banned=("7. 영어 금지 표현 (쓰지 않는다): " + "; ".join(banned) + "\n") if banned else "",
            rules=LOCALIZE_RULES,
            glossary=glossary_text(prev_glossary),
            source=source,
            inputs=inputs,
            instruction=f"\n## 대표의 추가 지시 (가장 우선)\n{ctx['instruction']}\n" if ctx.get("instruction") else "",
        )
        _report(ctx, "영어로 옮기는 중")
        r = writer.json(system, task, TRANSLATE_SCHEMA, max_tokens=32000)
        data = r.data
        costs = [r.result.cost_entry()]
        if not (data.get("english") or "").strip():
            raise RuntimeError("영어판 본문이 비어 있어요. 다시 생성해 주세요.")
        save_json(media, f"{ck}/draft.json", {"data": data, "costs": costs})
    english = (data.get("english") or "").strip()
    glossary = merge_glossary(prev_glossary, data.get("glossary") or [])

    # 다듬기 검사: 미국 원어민 편집자 눈으로 어색한 곳만 고쳐요. 실패해도 번역은 그대로 써요
    polish: dict[str, Any] = {}
    try:
        _report(ctx, "미국 독자 눈으로 다듬는 중")
        pr = writer.json(
            system,
            polish_task(
                source=source,
                english=english,
                fix_shape="find는 영어판에 있는 그대로 옮긴 짧은 구절(한 문장 이내, 본문에 한 번만 나오는 것), replace는 바꿀 말, id는 빈 문자열.",
                banned=banned,
                glossary=glossary,
                max_fixes=40,
            ),
            POLISH_SCHEMA,
            effort="medium",
            max_tokens=16000,
        )
        costs.append(pr.result.cost_entry())
        english, applied, skipped = apply_text_fixes(english, pr.data.get("fixes") or [])
        polish = {"verdict": pr.data.get("verdict") or "", "applied": applied, "skipped": skipped}
    except Exception as e:  # noqa: BLE001 - 다듬기는 덤이에요. 크레딧 부족 같은 오류는 번역 결과를 지키고 알려요
        polish = {"verdict": "", "applied": [], "skipped": [], "error": f"다듬기 검사를 못 했어요: {str(e)[:200]}"}

    en_paras = _paragraphs(english)
    words = len(re.findall(r"[A-Za-z0-9'’-]+", english))
    notes = list(data.get("notes") or [])
    for term in banned_hits(english, banned):
        notes.append({"kind": "banned", "quote": term, "note": f"영어 금지 표현 '{term}'이 들어 있어요. 고친 뒤 승인해 주세요."})
    if abs(len(en_paras) - len(ko_paras)) > max(3, len(ko_paras) * 0.2):
        notes.append(
            {"kind": "length", "quote": "", "note": f"문단 수가 한국어판({len(ko_paras)}개)과 많이 달라요({len(en_paras)}개). 빠진 곳이 없는지 확인해 주세요."}
        )
    if polish.get("error"):
        notes.append({"kind": "meaning", "quote": "", "note": polish["error"]})
    body = {
        "stage": "translate",
        "kind": "translate",
        "markdown": english,
        "glossary": glossary,
        "notes": notes,
        "summary": data.get("summary") or "",
        "polish": polish,
        "stats": {"words": words, "paragraphs": len(en_paras), "ko_paragraphs": len(ko_paras)},
    }
    return body, costs

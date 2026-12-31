"""웹소설 회차 단계 (docs/07): ⑥ 집필, ⑦ 퇴고·교정, ⑧ 영어판.

집필은 글 단계 공통 흐름(초안 → 지침 점검 → 한 번 고쳐 쓰기)을 쓰고, 분량이 기준을 벗어나면 분량만 맞춰 한 번 더 고쳐 써요.
퇴고·교정은 본문을 고친 결과와 고친 곳 목록을 함께 받아요. 금지 소재는 고치지 않고 경고로 올려 대표가 판단해요.
"""

from __future__ import annotations

import re
from typing import Any

from .llm import TruncatedError
from .author import author_of, measure, voice_for
from .english import LOCALIZE_RULES, POLISH_SCHEMA, apply_text_fixes, banned_hits, banned_terms_en, glossary_text, load_json, merge_glossary, polish_task, save_json
from .textcheck import write_checked
from .visual import StageInputError, _arr, _obj, _report
from .voice import LEVELS, analysis_vocab, analyze, with_level, clamp_level, find_words, render_voice, rhythm_block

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


def _ckpt(ctx: dict[str, Any], stage: str) -> str:
    ep = (ctx.get("episode") or {}).get("number") or 0
    return f"series/{(ctx.get('series') or {}).get('id', 'x')}/ep{ep:03d}/{stage}/{ctx.get('artifact_id', 'x')}/_progress"


def run_manuscript(ctx: dict[str, Any], writer: Any, system: str, task: str, media: Any = None) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    # 원고(초안·점검·분량 맞추기)는 다듬기 전에 저장해요. 다시 시작하면 저장된 원고로 다듬기만 해요 (CLAUDE.md 1-1)
    ck = _ckpt(ctx, "manuscript")
    saved = load_json(media, f"{ck}/draft.json")
    if saved and isinstance(saved.get("body"), dict) and saved["body"].get("markdown"):
        body, costs = saved["body"], list(saved.get("costs") or [])
    else:
        body, costs = _write_manuscript(ctx, writer, system, task)
        save_json(media, f"{ck}/draft.json", {"body": body, "costs": costs})
    polish_body(ctx, writer, system, body, costs)
    _author_match(ctx, body)
    return body, costs


def _write_manuscript(ctx: dict[str, Any], writer: Any, system: str, task: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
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
    voice = voice_for(ctx.get("series"))
    if voice:
        body["voice"] = analyze(body["markdown"], voice["level"], analysis_vocab(voice))
    return body, costs


REWRITE_TASK = """# 과제: ⑥ 집필 — 난이도 맞춰 다시 쓰기

아래 '원고'를 어휘 난이도 {label}에 맞게 다시 써라. 줄거리, 사건과 장면 순서, 대사의 뜻, 인물 말투, 절단은 그대로 둔다.
바꾸는 것은 문장 길이와 어휘뿐이다.
- 문장 길이: 평균 {avg}자 안팎, 한 문장 {max_len}자를 넘기지 않는다. 긴 문장은 나누고, 너무 짧게 끊긴 문장은 이어도 된다
- 한자어: {hanja}
- 전문용어·고어: {jargon}
- 지금 원고의 어림 난이도: {score}단계 (평균 문장 {cur_avg}자, 목표보다 어려운 말 {hard})
- 분량은 원고와 비슷하게(±10%). 첫 줄 '# 회차 제목'을 그대로 두고, 본문만 쓴다. 설명이나 메모는 쓰지 마라.
{voice}{rhythm}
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
    voice = with_level(voice_for(ctx.get("series")), level)
    before = analyze(draft, level, analysis_vocab(voice))
    task = REWRITE_TASK.format(
        label=L["label"],
        avg=L["avgSentence"],
        max_len=L["maxSentence"],
        hanja=L["hanja"],
        jargon=L["jargon"],
        score=before["score"],
        cur_avg=before["avg_sentence"],
        hard=", ".join(f"{w['word']}→{w['easy']}" for w in before["hard_words"][:20]) or "없음",
        voice=render_voice(voice, "novel", "manuscript", genre=(ctx.get("series") or {}).get("genre")),
        rhythm=rhythm_block(ctx.get("habits"), author_of(ctx.get("series"))) + "\n",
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
        "voice": analyze(text, level, analysis_vocab(voice)),
        "rewrite": {"level": level, "before": before, "base_stats": stats(draft)},
    }
    polish_body(ctx, writer, system, body, costs, level=level)
    _author_match(ctx, body)
    return body, costs


def _author_match(ctx: dict[str, Any], body: dict[str, Any]) -> None:
    """작가 스타일 작품이면 다 쓴 본문의 문체 일치도를 붙여요 (코드 계산, 돈이 들지 않아요)"""
    am = measure(body.get("markdown") or "", author_of(ctx.get("series")))
    if am:
        body["author_match"] = am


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
2. 문체: 번역투, AI 문체, 단조로운 끝맺음, 너무 긴 문단(모바일 기준 1~4문장), 짧은 문장이 줄줄이 끊기는 곳(이어 쓴다), 낱말 뜻을 설명하는 문장(뺀다)
3. 분량: 공백 포함 {lo}~{hi}자 (지금 {chars}자). 교정으로 크게 늘리거나 줄이지 않는다
4. 반복: 가까이에서 되풀이되는 단어·어미·문장 구조
5. 설정 충돌: 인물 이름·호칭·존댓말·나이·시간 순서·세계 규칙이 '승인된 앞 단계'와 앞 회차에 맞는지
6. 금지 소재(B-1~B-5)와 민감 사항(X-1~X-6): 고치지 말고 warnings에 원문 그대로 인용해 올린다
{banned}{voice}{author}
출력
- revised: 고친 본문 전체 (첫 줄 회차 제목 포함, 원고와 같은 형식). 원고에서 문단 사이를 평소보다 더 띄운 곳(빈 줄 여러 개)은 작가가 일부러 띄운 것이니 빈 줄 수를 그대로 둔다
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
    voice = voice_for(ctx.get("series"))
    author = author_of(ctx.get("series"))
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
        author=(
            f"9. 작가 스타일: 이 작품은 '{author['name']}'의 목소리로 쓴다(시스템의 '이 작품의 작가' 절). 설계서가 고른 시점·시제·문장 길이·끝맺음·문단 호흡은 단조로움이 아니라 "
            "작가의 문체이니 2번 기준으로 고치지 않는다. 설계서에서 벗어난 문장만 고친다. kind는 style\n"
        )
        if author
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
        body["voice"] = analyze(revised, voice["level"], analysis_vocab(voice))
    am = measure(revised, author)
    if am:
        body["author_match"] = am
    return body, [r.result.cost_entry()]


# ── 문장 다듬기 (소리 내어 읽기) ──
# 대표 요청 2026-12-07: 1~3화가 '했다. 했다. 했다.'로 뚝뚝 끊기고, 용어 풀이 문장·버릇 표현·이음매가 거슬렸어요.
# 원고 전체를 다시 쓰면 새 이음매가 생기니, 걸리는 문장만 '이 구절 → 이렇게'로 받아 그 자리만 바꿔요.
# 같은 호출에서 독자가 눌러 볼 용어 풀이(terms)와 이 작품의 버릇 표현(habits)도 받아요.

SHORT_SENTENCE = 20  # 이 글자 수 이하를 짧은 문장으로 봐요
_QUOTE = re.compile(r"^\s*[\"“'‘「『]")
_SPLIT = re.compile(r"(?<=[.!?…])[\"'”’」』)]*\s+")

PROSE_KINDS = ["rhythm", "explain", "repeat", "seam", "subject", "voice", "other"]
PROSE_SCHEMA = _obj(
    {
        "fixes": _arr(_obj({"find": _STR, "replace": _STR, "kind": {"type": "string", "enum": PROSE_KINDS}, "reason": _STR})),
        "terms": _arr(_obj({"term": _STR, "meaning": _STR})),
        "habits": _arr(_STR),
        "summary": _STR,
    }
)


def prose_metrics(text: str, short_run: int = 5, da_run: int = 6) -> dict[str, Any]:
    """서술 문장(대사 줄 제외)의 리듬 지표. 짧은 문장·'~다.' 끝맺음이 몇 개 연달아 나오는지, 특히 걸리는 문단(hot).
    short_run·da_run: 이만큼 연달아 나오면 걸리는 문단으로 봐요 (작가 스타일이 짧은 문장·현재형을 고르면 늘려요)."""
    sents: list[str] = []
    run_short = run_da = max_short = max_da = 0
    hot: list[str] = []
    for ln in body_lines(text):
        ln = ln.strip()
        if ln.startswith("＊") or _QUOTE.match(ln):
            run_short = run_da = 0
            continue
        flagged = False
        for sent in _SPLIT.split(ln):
            sent = sent.strip()
            if not sent:
                continue
            sents.append(sent)
            run_short = run_short + 1 if len(sent) <= SHORT_SENTENCE else 0
            run_da = run_da + 1 if sent.endswith("다.") else 0
            max_short, max_da = max(max_short, run_short), max(max_da, run_da)
            if (run_short >= short_run or run_da >= da_run) and not flagged:
                flagged = True
                hot.append(ln[:140])
    n = len(sents) or 1
    return {
        "sentences": len(sents),
        "avg_sentence": round(sum(len(x) for x in sents) / n, 1),
        "short_ratio": round(sum(1 for x in sents if len(x) <= SHORT_SENTENCE) * 100 / n),
        "da_ratio": round(sum(1 for x in sents if x.endswith("다.")) * 100 / n),
        "max_short_run": max_short,
        "max_da_run": max_da,
        "hot": hot[:15],
    }


def known_terms(ctx: dict[str, Any], text: str) -> list[str]:
    """이미 뜻풀이가 있는 말: 작품 용어 풀이, 전에 자동으로 넣었던 말, 기본 사전(3단계 이상, 독자 화면과 같은 기준)"""
    voice = ((ctx.get("series") or {}).get("brief") or {}).get("voice") or {}
    out = [str(g.get("term") or "") for g in voice.get("glossary") or [] if isinstance(g, dict)]
    out += [str(t) for t in voice.get("glossaryAutoSeen") or []]
    out += [str(h.get("term") or "") for h in ((ctx.get("series") or {}).get("brief") or {}).get("glossHidden") or [] if isinstance(h, dict)]
    out += [w["word"] for w in find_words(text) if w.get("level", 0) >= 3]
    return [t for t in dict.fromkeys(out) if t.strip()]


def in_text(term: str, text: str) -> bool:
    """본문에 낱말로 나오는지. '쎄빠지게' 속의 '지게'처럼 다른 말에 숨은 글자는 아니에요 (web lib/voice.ts hasTerm과 같은 기준)"""
    return re.search(r"(?<![가-힣])" + re.escape(term), text) is not None


def clean_terms(raw: Any, text: str, known: list[str], limit: int = 8) -> list[dict[str, str]]:
    """모델이 준 용어 풀이 중 본문에 실제로 나오고, 아직 풀이가 없고, 한 글자가 아닌 것만 (한 글자는 다른 말에 섞여 밑줄이 잘못 그어져요)"""
    seen = set(known)
    out: list[dict[str, str]] = []
    for t in raw or []:
        if not isinstance(t, dict):
            continue
        term = str(t.get("term") or "").strip()[:30]
        meaning = " ".join(str(t.get("meaning") or "").split())[:160]
        if len(term) < 2 or not meaning or term in seen or not in_text(term, text):
            continue
        seen.add(term)
        out.append({"term": term, "meaning": meaning})
        if len(out) >= limit:
            break
    return out


PROSE_TASK = """# 과제: 문장 다듬기 (소리 내어 읽기)

아래 '원고'를 소리 내어 읽는 편집자처럼 읽고, 읽다가 걸리는 문장만 고쳐라. 원고 전체를 다시 쓰지 않는다.
줄거리, 사건과 장면 순서, 대사의 뜻, 인물 말투, 회차 끝 절단은 바꾸지 않는다. 분량은 크게 바꾸지 않는다.

고칠 것 (kind)
- rhythm: 짧은 문장이 줄줄이 이어지거나 '~었다.'가 되풀이되는 곳. 연결어미로 잇거나 끝맺음을 바꾼다
- explain: 낱말 뜻을 사전처럼 설명하는 문장. 빼거나 행동·대사 속에 녹인다 (뜻은 terms로 옮긴다)
- repeat: 가까이에서, 또는 앞 회차에서 되풀이된 표현. 다른 말로 바꾸거나 뺀다
- seam: 이음말(그래도·그런데·그리고)이 가리키는 게 없거나, 앞뒤 문장이 이어지지 않는 곳
- subject: 주어나 대사 화자가 헷갈리는 곳
{author}{level}{rhythm}

## 지금 원고의 리듬 지표 (코드로 잰 값)
- 서술 문장 평균 {avg}자, 20자 이하 짧은 문장 {short}%, '~다.'로 끝나는 문장 {da}%
- 짧은 문장 최대 {max_short}개 연속, '~다.' 최대 {max_da}개 연속
{hot}
출력
- fixes: find는 원고에 있는 그대로 옮긴 구절(한 문장~네 문장, 원고에 한 번만 나오는 것), replace는 바꿀 글. 많아야 {max_fixes}개, 읽기에 가장 걸리는 곳부터. 고칠 게 없으면 빈 목록
- terms: 독자가 몰라서 눌러 볼 만한 말(작품 고유 용어, 옛 제도·관직·물건·장소·날짜 말). 아래 '이미 풀이가 있는 말'은 뺀다. 많아야 8개.
  meaning은 쉬운 말로 1~3문장, 150자 이내: 무엇인지, 그 시대에 어떤 것이었는지. 이 작품에서 지어낸 설정이면 '이 작품에서'로 시작한다. 앞으로의 줄거리는 알려 주지 않는다
- habits: 이 원고에서 두 번 넘게 나오는 인물 버릇·표현 (예: '무진의 눈은 손부터 갔다'). 다음 회차에서 피하게 알려 줘요. 많아야 6개
- summary: 대표에게 보여줄 한 문장
{habits}
## 이미 풀이가 있는 말
{known}

## 원고
{draft}
"""


def polish_body(ctx: dict[str, Any], writer: Any, system: str, body: dict[str, Any], costs: list[dict[str, Any]], level: int | None = None) -> None:
    """본문에 문장 다듬기를 한 번 적용해요 (약 $0.1~0.2). 실패해도 원고는 그대로 두고 카드에 알려요."""
    draft = body.get("markdown") or ""
    if not draft.strip() or not hasattr(writer, "json"):
        return
    author = author_of(ctx.get("series"))
    # 작가 스타일이 짧은 문장을 많이 쓰거나 현재형('-ㄴ다.')이면 연달아 나오는 것 자체가 문체라 걸리는 문단으로 보지 않아요
    runs = {}
    if author:
        runs = {"short_run": 99 if author["metrics"]["short_max"] >= 60 else 5, "da_run": 99 if author["tense"] == "present" else 6}
    before = prose_metrics(draft, **runs)
    voice = voice_for(ctx.get("series"))
    lv = level or (voice or {}).get("level")
    level_line = ""
    if lv:
        L = LEVELS[clamp_level(lv)]
        level_line = f"- 어휘 난이도는 {L['label']}다. 쉬운 말은 어려운 말로 바꾸지 않고, 한 문장 {L['maxSentence']}자를 넘기지 않는다\n"
        av = analysis_vocab(with_level(voice, clamp_level(lv)))
        if av:
            level_line += f"- 어휘는 {LEVELS[av['level']]['label']} 수준으로 쓴다. 이보다 어려운 말이 보이면 쉬운 우리말로 바꾼다 (kind는 other)\n"
    known = known_terms(ctx, draft)
    task = PROSE_TASK.format(
        author=(
            f"- voice: 작가 '{author['name']}'의 설계서(시스템의 '이 작품의 작가' 절)에서 벗어나 평범한 웹소설 문체로 돌아간 문장. 그 작가의 목소리로 바꾼다. "
            "rhythm은 아래 작가의 리듬 목표값을 기준으로 보고, 목표값 안에 있는 짧은 문장·끝맺음은 고치지 않는다\n"
        )
        if author
        else "",
        level=level_line,
        rhythm=rhythm_block(author=author),
        avg=before["avg_sentence"],
        short=before["short_ratio"],
        da=before["da_ratio"],
        max_short=before["max_short_run"],
        max_da=before["max_da_run"],
        hot=("- 특히 걸리는 문단:\n" + "\n".join(f"  - {h}" for h in before["hot"]) + "\n") if before["hot"] else "",
        max_fixes=40,
        habits=("\n## 앞 회차에서 이미 여러 번 쓴 표현 (이번 원고에 나오면 repeat로 고친다)\n" + "\n".join(f"- {h}" for h in ctx["habits"][:12]) + "\n")
        if ctx.get("habits")
        else "",
        known=", ".join(known[:120]) or "없음",
        draft=draft,
    )
    _report(ctx, "소리 내어 읽으며 문장 다듬는 중")
    try:
        r = writer.json(system, task, PROSE_SCHEMA, effort="medium", max_tokens=16000)
    except Exception as e:  # noqa: BLE001 - 다듬기는 덤이에요. 실패해도 원고(이미 돈을 쓴 결과)는 지켜요
        body["polish"] = {"applied": [], "skipped": [], "summary": "", "before": before, "after": before, "error": f"문장 다듬기를 못 했어요: {str(e)[:200]}"}
        return
    costs.append(r.result.cost_entry())
    data = r.data if isinstance(r.data, dict) else {}
    fixes = [f for f in data.get("fixes") or [] if isinstance(f, dict)]
    text, applied, skipped = apply_text_fixes(draft, fixes)
    kinds = {str(f.get("find")): f.get("kind") for f in fixes}
    for a in applied + skipped:
        a["kind"] = kinds.get(a["find"]) or "other"
    body["markdown"] = text
    body["stats"] = stats(text)
    if voice or level:
        body["voice"] = analyze(text, clamp_level(lv or 3), analysis_vocab(with_level(voice, clamp_level(lv or 3))))
    body["polish"] = {"applied": applied, "skipped": skipped, "summary": str(data.get("summary") or ""), "before": before, "after": prose_metrics(text, **runs)}
    body["terms"] = clean_terms(data.get("terms"), text, known)
    body["habits"] = [str(h).strip()[:60] for h in data.get("habits") or [] if str(h).strip()][:6]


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

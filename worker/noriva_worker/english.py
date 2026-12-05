"""영어판 공통 규칙 (웹툰 ⑧ 말풍선 영어 대사, 웹소설 ⑧ 영어판).

목표: 미국 독자가 번역문이라는 느낌 없이 읽게 한다. 말(말투, 호칭, 관용 표현)은 미국 영어로 바꾸고,
배경(한국의 장소, 음식, 설화, 이름)은 바꾸지 않고 문장 안에서 짧게 풀어 준다.

- LOCALIZE_RULES: 두 형식의 번역 지시에 똑같이 붙는 현지화 규칙 (호칭 규칙 포함)
- banned_hits: 영어 금지 표현이 들어갔는지 코드로 세기 (돈이 들지 않는 검사)
- 다듬기 검사(POLISH): 번역이 끝난 뒤 미국 원어민 편집자 눈으로 어색한 곳만 골라 고친다.
  번역 결과는 다듬기 전에 저장해서(CLAUDE.md 1-1) 다듬기가 실패해도 번역은 버리지 않는다.
"""

from __future__ import annotations

import json
import re
from typing import Any

LOCALIZE_RULES = """미국 독자용 현지화 규칙 (모든 작품 공통)
L1. 번역문처럼 읽히면 실패다. 한국어 어순, 주어 생략, 높임 어미를 그대로 옮기지 말고 미국 사람이 실제로 말하고 쓰는 문장으로 다시 써라.
L2. 호칭은 아래처럼 옮기고, 한 번 정한 방식은 용어집에 적어 끝까지 같게 쓴다.
  - 오빠, 형, 누나, 언니(가족이 아닌 사이): 기본은 이름으로 부르거나 호칭을 빼고, 친밀감은 말투로 살린다. 'oppa' 같은 로마자는 쓰지 않는다.
  - 가족 호칭(엄마, 아빠, 할머니, 형, 누나 등 실제 가족): Mom, Dad, Grandma, 또는 이름. 'my older brother'처럼 설명하는 말은 처음 한 번만.
  - 선배, 후배: 이름으로 부르고, 위아래 관계는 존중하는 말투와 문장으로 보여 준다. 처음 소개할 때만 'a senior from my department'처럼 풀어 준다.
  - 선생님: 학교 선생님은 Mr./Ms. + 성, 의사는 Doctor/Dr. + 성, 그 밖의 어른은 sir/ma'am 또는 이름.
  - ~씨, ~님: 성인 사이 예의는 Mr./Ms. + 성 또는 이름. 'Jiwoo-ssi', '-nim'처럼 붙이지 않는다.
  - 사극 호칭(나리, 마님, 전하, 마마, 대감, 사또 등): my lord, my lady, Your Majesty, Your Highness, Magistrate처럼 영어 사극에서 쓰는 말로.
  - 예외: 호칭이 바뀌는 순간 자체가 사건이면(선배 → 이름, 존댓말 → 반말), 그 변화가 영어에서도 눈에 띄게 쓴다(성 → 이름, 격식체 → 편한 말투, 처음으로 별명 부르기).
L3. 존댓말과 반말의 거리는 단어의 격식, 문장 길이, 줄임말(I'm, gonna), 상대를 부르는 말로 보여 준다.
L4. 한국 속담, 관용 표현, 말장난은 뜻이 같은 미국 표현으로 바꾸거나, 없으면 뜻을 살린 자연스러운 말로 새로 쓴다. 글자 그대로 옮기지 않는다.
L5. 욕설과 감탄사(헐, 대박, 아이고, 어머, 젠장)는 그 인물이 미국 사람이라면 할 말로 바꾼다. 세기는 원문과 같게(연령 등급을 넘지 않게).
L6. 배경은 바꾸지 않는다. 한국의 장소, 음식, 설화, 의식, 이름은 그대로 두고, 처음 나올 때 문장 안에서 짧게 풀어 준다(예: 'a bowl of tteokbokki, the spicy rice cakes'). 미국 음식이나 지명으로 바꾸지 않는다. 각주는 쓰지 않는다.
L7. 나이, 돈, 단위: 나이는 숫자 그대로 쓴다(한국식 나이 설명을 넣지 않는다). 원화 금액은 그대로 쓰되 크기가 중요하면 문장으로 감을 준다. 미터·킬로그램은 그대로 둔다.
L8. 인물 이름은 로마자로 쓰고 성-이름 순서를 원문과 같게 둔다. 용어집의 표기가 있으면 반드시 그대로 쓴다."""


def banned_terms_en(ctx: dict[str, Any]) -> list[str]:
    """영어 금지 표현 (금지어 장부의 영어 대사 항목)"""
    return [t["term"] for t in ctx.get("banned_terms") or [] if t.get("kind") == "dialogue_en" and t.get("term")]


def banned_hits(text: str, banned: list[str]) -> list[str]:
    """글에 들어간 영어 금지 표현 (대소문자, 곧은·굽은 따옴표 구분 없이)"""
    norm = (text or "").lower().replace("’", "'")
    return [t for t in banned if t and t.lower().replace("’", "'") in norm]


def glossary_text(glossary: list[dict[str, Any]]) -> str:
    """지난 회 용어집을 지시에 붙일 글로"""
    rows = [g for g in glossary or [] if isinstance(g, dict) and g.get("ko") and g.get("en")]
    if not rows:
        return ""
    return "\n## 지난 회 용어집 (이름·호칭·용어를 그대로 쓴다)\n" + "\n".join(
        f"- {g['ko']} → {g['en']}" + (f" ({g['note']})" if g.get("note") else "") for g in rows
    ) + "\n"


def merge_glossary(prev: list[dict[str, Any]], new: list[dict[str, Any]], limit: int = 200) -> list[dict[str, Any]]:
    """지난 회 용어집에 이번 회 항목을 더해요. 같은 한국어 낱말은 지난 회 표기를 지켜요."""
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for g in [*(prev or []), *(new or [])]:
        if not isinstance(g, dict):
            continue
        ko = str(g.get("ko") or "").strip()
        if not ko or ko in seen or not str(g.get("en") or "").strip():
            continue
        seen.add(ko)
        out.append({"ko": ko, "en": str(g["en"]).strip(), "note": str(g.get("note") or "")})
    return out[:limit]


# ── 다듬기 검사 (미국 원어민 편집자) ──

_STR = {"type": "string"}

POLISH_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["fixes", "verdict"],
    "properties": {
        "fixes": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["id", "find", "replace", "reason"],
                "properties": {"id": _STR, "find": _STR, "replace": _STR, "reason": _STR},
            },
        },
        "verdict": _STR,
    },
}

POLISH_TASK = """# 과제: 영어판 다듬기 — 미국 원어민 편집자 검사

너는 미국 웹툰·웹소설 플랫폼의 원어민 편집자다. 아래 영어판을 한국어 원문과 나란히 읽고,
미국 독자가 "번역한 글 같다", "사람이 이렇게 말하지 않는다"고 느낄 곳만 골라 고쳐라.

고칠 것
- 한국어 어순이나 표현을 그대로 옮긴 문장, 어색한 관용 표현, 딱딱하거나 교과서 같은 대사
- 아래 현지화 규칙(L1~L8)을 어긴 곳: 로마자 호칭(oppa, sunbae, -ssi 등), 글자 그대로 옮긴 속담, 풀어 주지 않은 한국 고유어
- 용어집과 다른 이름·호칭 표기
- 금지 표현{banned_line}
고치지 않을 것
- 이미 자연스러운 문장 (취향 차이로 바꾸지 않는다), 줄거리·뜻·인물 말투, 한국 배경(장소, 음식, 설화, 이름)

출력
- fixes: 고칠 곳마다 하나, 많아야 {max_fixes}개. 중요한 것부터.
  {fix_shape}
  reason은 대표에게 보여 줄 한국어 한 문장.
- verdict: 대표에게 보여 줄 한국어 한두 문장 (미국 독자가 읽기에 어떤지, 고친 곳의 공통점)

{rules}
{glossary}
## 한국어 원문
{source}

## 영어판
{english}
"""


def polish_task(*, source: str, english: str, fix_shape: str, banned: list[str], glossary: list[dict[str, Any]], max_fixes: int) -> str:
    return POLISH_TASK.format(
        banned_line=(": " + "; ".join(banned)) if banned else "",
        max_fixes=max_fixes,
        fix_shape=fix_shape,
        rules=LOCALIZE_RULES,
        glossary=glossary_text(glossary),
        source=source,
        english=english,
    )


def apply_text_fixes(english: str, fixes: list[dict[str, Any]]) -> tuple[str, list[dict[str, str]], list[dict[str, str]]]:
    """웹소설 본문에 다듬기를 적용해요. find가 본문에 정확히 한 번 있을 때만 바꿔요 (엉뚱한 곳을 바꾸지 않게).
    (고친 본문, 적용한 것, 적용 못 한 것)을 돌려줘요."""
    applied: list[dict[str, str]] = []
    skipped: list[dict[str, str]] = []
    for f in fixes or []:
        find, rep = str(f.get("find") or ""), str(f.get("replace") or "")
        if not find.strip() or find == rep:
            continue
        if english.count(find) == 1:
            english = english.replace(find, rep)
            applied.append({"find": find, "replace": rep, "reason": str(f.get("reason") or "")})
        else:
            skipped.append({"find": find, "replace": rep, "reason": str(f.get("reason") or "")})
    return english, applied, skipped


def apply_line_fixes(en: dict[str, str], fixes: list[dict[str, Any]], max_words: int = 25) -> tuple[dict[str, str], list[dict[str, str]]]:
    """웹툰 말풍선에 다듬기를 적용해요. 있는 대사 id만, 말풍선 길이(25단어)를 넘지 않는 것만."""
    out = dict(en)
    applied: list[dict[str, str]] = []
    for f in fixes or []:
        lid, rep = str(f.get("id") or ""), str(f.get("replace") or "").strip()
        if lid not in out or not rep or rep == out[lid]:
            continue
        if len(re.findall(r"\S+", rep)) > max_words:
            continue
        applied.append({"id": lid, "before": out[lid], "after": rep, "reason": str(f.get("reason") or "")})
        out[lid] = rep
    return out, applied


def load_json(media: Any, key: str) -> Any:
    if media is None:
        return None
    try:
        b = media.get(key)
        return json.loads(b) if b else None
    except Exception:
        return None


def save_json(media: Any, key: str, data: Any) -> None:
    if media is None:
        return
    try:
        media.put(key, json.dumps(data, ensure_ascii=False).encode(), content_type="application/json")
    except Exception:  # 저장이 안 돼도 작업은 계속해요 (이어 하기만 못 할 뿐)
        pass

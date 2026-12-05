"""연재 설정(독자 화면 정보) 채우기.

승인한 ① 기획안, ② 스토리, ③ 인물과 뿌리 소재를 읽고 제목, 한 줄 소개, 뿌리 노트를 한국어·영어로 써요.
대표가 이미 적은 칸은 덮지 않아요 (저장할 때 빈 칸만 채움).
"""

from __future__ import annotations

from typing import Any

from .genre import genre_block
from .llm import TruncatedError
from .scout import ROOT_RULES
from .visual import _STR, _obj

# 독자 화면에 바로 보이는 한국어 소개 글의 문장 기준. 처음 쓸 때와 다듬을 때 같이 써요.
KO_PROSE_RULES = """\
- 한 문장은 50자 안팎으로 짧게 쓰고, 한 문장에 '~고, ~며, ~는데'를 여러 번 이어 붙이지 않아요.
- 주어와 서술어가 맞게 쓰고, 조사(은/는, 이/가, 을/를, 에/에서)를 정확하게 써요.
- 문장 끝을 하나로 맞춰요. 뿌리 노트는 '~다'로 끝나는 평서문으로, 같은 어미를 세 번 넘게 잇지 않아요.
- 번역투를 쓰지 않아요: '~에 대한', '~을 통해', '~로 인해', '~하는 것이다', '그녀', '그것은', '~를 가지고 있다', '~되어진다' 같은 이중 피동.
- 한자어를 늘어놓지 말고 쉬운 우리말을 골라요 (예: '모티브로 하여 재해석한' → '바탕으로 새로 쓴').
- 같은 낱말(뿌리, 이야기, 작품)을 가까이에서 되풀이하지 않아요.
- 원전 이름은 『』나 따옴표 없이 자연스럽게 문장 안에 넣어요 (예: 조선 후기 소설 장화홍련전).
- 소리 내어 읽었을 때 한 번에 뜻이 들어오는지 확인해요.
"""

SYSTEM = ROOT_RULES + """
당신은 NORIVA의 연재 편집자예요. 승인된 기획 자료를 읽고 독자 화면에 보일 작품 정보를 써요.
- 제목: 기획안에서 대표가 고른 안의 제목을 그대로 써요. 기획안이 여러 개 남아 있으면 스토리·인물과 맞는 안의 제목을 써요. 새로 지어내지 않아요.
- 영어 제목: 한국어 제목을 직역하지 말고 영어권 독자가 바로 이해하고 끌릴 제목으로 (기획안에 영어 제목이 있으면 그것을 써요).
- 한 줄 소개: 스포일러 없이 첫 화를 보고 싶게 만드는 한두 문장. 한국어 80자, 영어 160자 안팎. 작품 장르의 분위기(로맨스면 설렘, 코믹이면 유쾌함)가 느껴지게 써요.
- 뿌리 노트: 작품이 어떤 한국 설화·역사·민속에서 왔는지 두세 문장. 원전 이름(문헌·전승 지역)을 밝히고, 원전과 재해석한 부분을 구분해요 (R-4). 자료에서 확인되지 않은 사실은 쓰지 않아요.
- 영어 문장은 번역투가 아닌 자연스러운 영어로, 한국 고유어는 로마자 표기 후 짧게 풀어요.

한국어 문장 기준 (한 줄 소개, 뿌리 노트)
""" + KO_PROSE_RULES

SCHEMA = _obj(
    {
        "title": _STR,
        "titleEn": _STR,
        "logline": _STR,
        "loglineEn": _STR,
        "rootNote": _STR,
        "rootNoteEn": _STR,
    }
)


def meta_task(ctx: dict[str, Any]) -> str:
    s = ctx["series"]
    parts = [
        f"작품: {s['title']} / 장르: {s['genre']} / 연령: {(s.get('brief') or {}).get('ageRating', '')}",
        genre_block(s),
        "",
        "## 뿌리 소재",
        *[f"- {src['name']}: {src['summary']}" for src in ctx["sources"]],
    ]
    for label, text in ctx["inputs"]:
        parts += ["", f"## 승인된 {label}", text[:12000]]
    parts += ["", "위 자료로 연재 설정 여섯 칸을 써 주세요."]
    return "\n".join(parts)


POLISH_SYSTEM = """\
당신은 한국어 출판 교정·교열 편집자예요. 웹소설·웹툰 플랫폼 독자 화면에 실릴 작품 소개 글을 다듬어요.
뜻, 사실, 원전 이름, 인물 이름은 바꾸지 않고 문법, 낱말 고르기, 문장 흐름만 고쳐요. 새 사실을 더하지 않아요.

문장 기준
""" + KO_PROSE_RULES

POLISH_SCHEMA = _obj({"logline": _STR, "rootNote": _STR, "changes": _STR})


def polish_task(values: dict[str, str], genre: str) -> str:
    return "\n".join(
        [
            f"작품 장르: {genre}",
            "",
            "아래 두 글을 문장 기준에 맞게 다듬어 주세요. 고칠 데가 없으면 그대로 돌려줘요.",
            "- logline: 한 줄 소개 (한국어 80자 안팎, 한두 문장)",
            "- rootNote: 뿌리 노트 (두세 문장, '~다'로 끝나는 평서문)",
            "- changes: 무엇을 고쳤는지 한 문장",
            "",
            "## 한 줄 소개",
            values.get("logline", ""),
            "",
            "## 뿌리 노트",
            values.get("rootNote", ""),
        ]
    )


LIMITS = {"title": 100, "titleEn": 150, "logline": 400, "loglineEn": 600, "rootNote": 800, "rootNoteEn": 1200}


def run_series_meta(ctx: dict[str, Any], model: Any) -> tuple[dict[str, str], list[dict[str, Any]]]:
    """쓰기 한 번 + 한국어 다듬기 한 번 (합쳐 약 $0.1). 다듬기가 실패해도 쓴 결과는 그대로 써요."""
    r = model.json(SYSTEM, meta_task(ctx), SCHEMA, effort="medium", max_tokens=8000)
    d = r.data
    values = {k: (d.get(k) or "").strip()[:n] for k, n in LIMITS.items()}
    costs = [r.result.cost_entry()]
    if not (values["logline"] or values["rootNote"]):
        return values, costs
    try:
        p = model.json(POLISH_SYSTEM, polish_task(values, ctx["series"].get("genre", "")), POLISH_SCHEMA, effort="low", max_tokens=3000)
    except Exception as e:  # noqa: BLE001
        # 다듬기가 어떤 이유로든 실패하면 처음 쓴 글을 그대로 저장해요 (이미 돈을 쓴 결과를 버리지 않아요, CLAUDE.md 1-1).
        # 끊긴 답이면 쓴 비용도 장부에 남겨요
        if isinstance(e, TruncatedError) and e.result is not None:
            costs.append(e.result.cost_entry())
        return values, costs
    costs.append(p.result.cost_entry())
    for k in ("logline", "rootNote"):
        polished = (p.data.get(k) or "").strip()
        # 빈 답이나 너무 짧아진 답(뜻이 빠졌을 수 있음)은 쓰지 않아요
        if values[k] and polished and len(polished) >= len(values[k]) * 0.5:
            values[k] = polished[: LIMITS[k]]
    return values, costs


# ── 회차 제목·요약 (승인된 스토리의 회차 요약에서) ──

EPISODE_SYSTEM = """\
당신은 NORIVA의 연재 편집자예요. 승인된 스토리 문서에서 지정한 회차의 정보를 찾아 옮겨요.
- 제목: 스토리의 회차 요약에 그 회차 제목이 있으면 그대로 써요. 없으면 회차 요약을 바탕으로 스포일러 없는 짧은 제목(15자 안팎)을 지어요.
- 영어 제목: 직역하지 말고 영어권 독자에게 자연스러운 짧은 제목으로 써요.
- 한 줄 요약: 스토리의 그 회차 한 줄 요약을 그대로 옮겨요 (대본 에이전트가 이 방향으로 써요).
- 스토리에 그 회차가 없으면(요약 범위를 넘음) 세 칸을 모두 빈 문자열로 두세요.
"""

EPISODE_SCHEMA = _obj({"title": _STR, "titleEn": _STR, "logline": _STR})


def run_episode_meta(ctx: dict[str, Any], model: Any) -> tuple[dict[str, str], list[dict[str, Any]]]:
    task = f"작품: {ctx['series_title']}\n찾을 회차: {ctx['number']}화\n\n## 승인된 스토리\n{ctx['story'][:30000]}"
    r = model.json(EPISODE_SYSTEM, task, EPISODE_SCHEMA, effort="low", max_tokens=2000)
    d = r.data
    values = {"title": (d.get("title") or "").strip()[:100], "titleEn": (d.get("titleEn") or "").strip()[:150], "logline": (d.get("logline") or "").strip()[:500]}
    return values, [r.result.cost_entry()]

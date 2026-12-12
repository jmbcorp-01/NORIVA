"""작가 스타일 (웹소설 문체 설계서, docs/08 '작가 스타일').

대표 요청 2026-12-07: 지금까지 나온 웹소설들이 장르가 달라도 같은 문체(3인칭 과거형, '~었다.'가 서술의 65~87%,
문단 두 문장, '고개를·손끝·숨을' 같은 몸짓)로 읽혔어요. 모든 작품이 같은 작가 역할·같은 숫자 규칙·같은 다듬기를 거치고,
작품마다 다른 건 한 줄짜리 문체 이름뿐이었기 때문이에요.

그래서 작품마다 '작가 스타일 설계서'를 둬요 (series.brief.authorStyle).
- 시점·시제, 서술자 태도, 문장 리듬 목표값, 대사·문단 호흡, 묘사·속마음·어휘·유머, 서명 기법, 피할 표현, 예시 문단
- 집필·다시 쓰기·다듬기·퇴고·점검·영어판이 모두 이 설계서를 기준으로 삼아요 (공통 숫자 규칙 대신)
- 결과 글의 '문체 지문'을 코드로 재서 설계서와 얼마나 맞는지(문체 일치도 /100) 보여 줘요. 돈이 들지 않아요
- 설계서가 없는 작품(이미 연재 중인 작품)은 예전과 똑같이 만들어요 (대표 결정 2026-12-07: 신규 작품부터)

후보 만들기(작업 'author_style'): 장르별 개성 카드(author_presets.json, 웹과 같은 파일)에서 대표가 고른 1~5개
(안 고르면 이 장르 카드 중 서로 다른 3개)로 후보를 설계 → 같은 장면을 후보마다 시험 문단 → 대표가 고름.
'후보 더 만들기'(payload.append)는 지난 후보와 시험 장면을 그대로 두고 새 후보만 붙여요 (대표 요청 2026-12-12).
후보 설계(호출 1번)와 시험 문단(후보마다 1번)은 나올 때마다 바로 저장하고, 다시 시작하면 남은 것만 써요 (CLAUDE.md 1-1).
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Callable

from .llm import TruncatedError


def _obj(props: dict[str, Any]) -> dict[str, Any]:
    return {"type": "object", "properties": props, "required": list(props), "additionalProperties": False}


def _arr(items: dict[str, Any]) -> dict[str, Any]:
    return {"type": "array", "items": items}


def _report(ctx: dict[str, Any], step: str, done: int | None = None, total: int | None = None) -> None:
    fn = ctx.get("progress")
    if fn:
        fn(step, done, total)

_STR = {"type": "string"}
_INT = {"type": "integer"}

POV = {
    "first": "1인칭 (주인공 '나'의 목소리)",
    "third": "3인칭 한 사람 시점 (주인공 곁에 붙어서)",
    "third_multi": "3인칭 여러 시점 (장면마다 시점 인물이 바뀜)",
    "omniscient": "3인칭 전지적 (서술자가 모든 인물을 내려다봄)",
}
TENSE = {"past": "과거형 (-었다)", "present": "현재형 (-ㄴ다/-는다)"}

# 서술 문장 리듬 목표값의 기본값과 허용 범위 (대표가 고칠 때 이 범위로 잘라요)
METRIC_DEFAULTS = {"avg_lo": 20, "avg_hi": 32, "short_max": 50, "past_max": 70, "dialogue_lo": 20, "dialogue_hi": 40, "para_lo": 1.5, "para_hi": 3.0}
METRIC_BOUNDS = {
    "avg_lo": (8, 80),
    "avg_hi": (10, 100),
    "short_max": (5, 95),
    "past_max": (5, 100),
    "dialogue_lo": (0, 90),
    "dialogue_hi": (5, 95),
    "para_lo": (1.0, 8.0),
    "para_hi": (1.0, 10.0),
}

# 모든 작품에 너무 자주 나온 표현 (공개된 6작품 11개 회차 측정, 2026-12-07). 작가 스타일 작품은 한 회에 두 번까지만 써요
HOUSE_TICS: list[tuple[str, str, re.Pattern[str]]] = [
    ("고개를", "고개를 끄덕이다·숙이다·돌리다", re.compile(r"고개를")),
    ("손끝", "손끝에 남다·손끝이 떨리다", re.compile(r"손끝")),
    ("숨을", "숨을 들이켜다·삼키다·고르다", re.compile(r"숨을")),
    ("그러니까 풀이", "'영등달, 그러니까 ~' 식으로 낱말 뜻을 끼워 넣기", re.compile(r"[가-힣]+, 그러니까 ")),
    ("한 줄 폭로", "'○○이었다.'처럼 짧은 명사 문장으로 정체를 드러내기", re.compile(r"(?m)^[^\"“'‘\n]{1,12}(이었다|였다)\.\s*$")),
]


def _num(v: Any, key: str) -> float:
    lo, hi = METRIC_BOUNDS[key]
    try:
        x = float(v)
    except (TypeError, ValueError):
        x = float(METRIC_DEFAULTS[key])
    x = min(hi, max(lo, x))
    return round(x, 1) if key.startswith("para") else float(int(round(x)))


def clean_metrics(raw: Any) -> dict[str, float]:
    raw = raw if isinstance(raw, dict) else {}
    m = {k: _num(raw.get(k, METRIC_DEFAULTS[k]), k) for k in METRIC_DEFAULTS}
    for lo, hi in (("avg_lo", "avg_hi"), ("dialogue_lo", "dialogue_hi"), ("para_lo", "para_hi")):
        if m[lo] > m[hi]:
            m[lo], m[hi] = m[hi], m[lo]
    return m


def _lines(v: Any, limit: int, size: int = 120) -> list[str]:
    if isinstance(v, str):
        v = v.splitlines()
    out = []
    for x in v or []:
        s = " ".join(str(x).split()).strip(" -•")[:size]
        if s and s not in out:
            out.append(s)
    return out[:limit]


TEXT_FIELDS = ("pitch", "narrator", "endings", "paragraph", "dialogue", "senses", "inner", "vocabulary", "humor", "structure")


def clean_author(raw: Any) -> dict[str, Any] | None:
    """설계서 모양 맞추기. 이름이 없으면 설계서가 없는 것으로 봐요."""
    if not isinstance(raw, dict):
        return None
    name = " ".join(str(raw.get("name") or "").split())[:40]
    if not name:
        return None
    out: dict[str, Any] = {"name": name}
    for k in TEXT_FIELDS:
        out[k] = " ".join(str(raw.get(k) or "").split())[:400]
    out["pov"] = raw.get("pov") if raw.get("pov") in POV else "third"
    out["tense"] = raw.get("tense") if raw.get("tense") in TENSE else "past"
    out["signatures"] = _lines(raw.get("signatures"), 4)
    out["avoid"] = _lines(raw.get("avoid"), 8)
    out["metrics"] = clean_metrics(raw.get("metrics"))
    out["exemplar"] = str(raw.get("exemplar") or raw.get("passage") or "").strip()[:3000]
    return out


def author_of(series: dict[str, Any] | None) -> dict[str, Any] | None:
    """작품의 작가 스타일. 웹소설이고 설계서를 정한 작품만. 없으면 None이라 예전과 똑같이 만들어요."""
    s = series or {}
    if s.get("format") != "novel":
        return None
    return clean_author((s.get("brief") or {}).get("authorStyle"))


def voice_for(series: dict[str, Any] | None) -> dict[str, Any] | None:
    """문체·난이도 프로필. 작가 스타일이 있으면 한 줄짜리 문체와 문체 샘플은 설계서에 양보해요 (난이도·말투 카드·용어는 그대로)."""
    from .voice import voice_of

    v = voice_of(series)
    if v and author_of(series):
        v = {**v, "style": "", "sample": ""}
    return v


# ── 과제에 붙는 설계서 ──


def _m(a: dict[str, Any]) -> dict[str, float]:
    return a.get("metrics") or clean_metrics(None)


def _fmt(x: float) -> str:
    return f"{x:g}"


def author_rhythm(a: dict[str, Any]) -> list[str]:
    """작가 스타일 작품의 문장 리듬 규칙. 공통 숫자 규칙(20자, 4개 연속) 대신 설계서의 목표값을 써요."""
    m = _m(a)
    tense = (
        "서술은 현재형('-ㄴ다/-는다')으로 쓴다. 과거형은 회상 장면에만 쓴다"
        if a.get("tense") == "present"
        else f"서술은 과거형으로 쓰되, '~었다/~였다'로 끝나는 서술 문장이 {_fmt(m['past_max'])}%를 넘지 않게 끝맺음을 바꿔 가며 쓴다"
    )
    return [
        f"서술 문장 길이: 평균 {_fmt(m['avg_lo'])}~{_fmt(m['avg_hi'])}자. 20자 이하 짧은 문장은 서술 문장의 {_fmt(m['short_max'])}%까지",
        tense,
        f"대사 줄은 전체 줄의 {_fmt(m['dialogue_lo'])}~{_fmt(m['dialogue_hi'])}%, 서술 문단은 평균 {_fmt(m['para_lo'])}~{_fmt(m['para_hi'])}문장",
        "낱말 뜻을 설명하는 문장을 따로 쓰지 않는다. 뜻은 대사·행동·상황으로 드러내고, 작품 용어는 독자가 눌러서 뜻을 본다",
        "주어가 바뀌면 주어를 쓰고, 누가 한 말인지 헷갈리는 대사에는 말한 사람을 밝힌다",
        "다른 NORIVA 작품에 너무 자주 나온 표현은 한 회에 두 번까지만 쓴다: " + ", ".join(f"{label}({ex})" for label, ex, _ in HOUSE_TICS),
    ]


def author_block(a: dict[str, Any] | None) -> str:
    """시스템 프롬프트 끝에 붙는 '이 작품의 작가' 절. 모든 회차 호출에서 같은 글이라 캐시돼요."""
    if not a:
        return ""
    m = _m(a)
    out = [
        "",
        "",
        f"## 이 작품의 작가: {a['name']} (작가 스타일 설계서, 이 작품의 모든 회차에 적용)",
        "이 작품은 아래 작가의 목소리로 쓴다. 위 지침의 문장 규칙(N-5 문단 길이, N-8 끝맺음 섞기, 문장 리듬)과 숫자가 다르면 이 설계서를 따른다. "
        "맞춤법, 금지 소재, 민감 사항, 설정·줄거리 규칙은 위 지침 그대로 지킨다. 실존 작가를 흉내 내지 않는다.",
    ]
    if a.get("pitch"):
        out.append(f"- 한 줄 소개: {a['pitch']}")
    out += [f"- 시점: {POV[a['pov']]}", f"- 시제: {TENSE[a['tense']]}"]
    labels = {
        "narrator": "서술자 태도",
        "endings": "끝맺음",
        "paragraph": "문단 호흡",
        "dialogue": "대사",
        "senses": "묘사 감각과 비유",
        "inner": "속마음 쓰는 법",
        "vocabulary": "어휘 색",
        "humor": "유머",
        "structure": "장면·회차 구성 습관",
    }
    out += [f"- {label}: {a[k]}" for k, label in labels.items() if a.get(k)]
    out.append(
        f"- 리듬 목표값: 서술 문장 평균 {_fmt(m['avg_lo'])}~{_fmt(m['avg_hi'])}자, 짧은 문장(20자 이하) {_fmt(m['short_max'])}%까지, "
        f"'~었다' 끝맺음 {_fmt(m['past_max'])}%까지, 대사 줄 {_fmt(m['dialogue_lo'])}~{_fmt(m['dialogue_hi'])}%, 문단 평균 {_fmt(m['para_lo'])}~{_fmt(m['para_hi'])}문장"
    )
    if a.get("signatures"):
        out.append("- 이 작가의 서명 기법 (회차마다 한두 번, 억지로 넣지 않는다): " + " / ".join(a["signatures"]))
    avoid = list(a.get("avoid") or []) + [f"{label}({ex})" for label, ex, _ in HOUSE_TICS]
    out.append("- 쓰지 않거나 한 회에 두 번까지만: " + " / ".join(avoid))
    out.append("- 영어판으로 옮길 때도 시점·시제·서술자 태도를 지킨다 (1인칭은 I, 현재형은 present tense, 유머는 유머로).")
    if a.get("exemplar"):
        out += [
            "",
            "### 이 작가의 예시 문단 (목소리 기준. 문장 길이, 끝맺음, 리듬, 서술자 태도, 대사 비율을 따른다. 내용·인물·표현은 베끼지 않는다)",
            "```",
            a["exemplar"],
            "```",
        ]
    return "\n".join(out)


AUTHOR_RULE_CODE = "AU-1"


def author_rule(a: dict[str, Any] | None, stage: str) -> list[tuple[str, str]]:
    """스스로 점검에 더하는 작가 스타일 규칙 (⑥ 집필만). 결과물만 보고 판단해서 앞 단계를 붙이지 않아요."""
    if not a or stage != "manuscript":
        return []
    return [
        (
            AUTHOR_RULE_CODE,
            f"본문이 '이 작품의 작가: {a['name']}' 설계서의 시점({POV[a['pov']]}), 시제({TENSE[a['tense']]}), 서술자 태도, 리듬 목표값, 대사 비중을 처음부터 끝까지 지키고 "
            "예시 문단과 같은 목소리로 읽힌다. 평범한 웹소설 문체로 돌아간 문단과 너무 자주 나온 공통 표현을 note에 적는다.",
        )
    ]


# ── 문체 지문 (코드로 재요, 돈이 들지 않아요) ──

_NOISE = re.compile(r"^\s*(#.*|[*＊]\s*[*＊]\s*[*＊]|-{3,}|={3,})\s*$")
_QUOTE = re.compile(r"^\s*[\"“'‘「『\[]")
_SPLIT = re.compile(r"(?<=[.!?…])[\"'”’」』)]*\s+")
_FIRST = re.compile(r"(?:^|[\s\"“(])(나는|내가|나를|나도|나의|내게|나한테|내 )")


def _jong(ch: str) -> int:
    o = ord(ch) - 0xAC00
    return o % 28 if 0 <= o < 11172 else -1


def _ending(sent: str) -> str:
    """서술 문장의 끝맺음: past(~었다.) / present(~ㄴ다·는다.) / other"""
    s = sent.rstrip("\"'”’」』) ")
    if not s.endswith("다."):
        return "other"
    before = s[-3] if len(s) >= 3 else ""
    if before and _jong(before) == 20:  # 받침 ㅆ: 했다, 갔다, 였다
        return "past"
    if s.endswith("는다.") or (before and _jong(before) == 4):  # 받침 ㄴ: 한다, 간다
        return "present"
    return "other"


def fingerprint(text: str) -> dict[str, Any]:
    """글의 문체 지문: 서술 문장 길이, 짧은 문장 비율, 끝맺음, 대사 비율, 문단 호흡, 1인칭, 공통 버릇 표현 횟수"""
    lines = [ln.strip() for ln in (text or "").splitlines() if ln.strip() and not _NOISE.match(ln)]
    dia = [ln for ln in lines if _QUOTE.match(ln)]
    nar = [ln for ln in lines if not _QUOTE.match(ln)]
    sents: list[str] = []
    paras: list[int] = []
    for ln in nar:
        ss = [s.strip() for s in _SPLIT.split(ln) if s.strip()]
        sents += ss
        paras.append(len(ss))
    n = len(sents) or 1
    ends = [_ending(s) for s in sents]
    nar_text = "\n".join(nar)
    chars = sum(len(ln) for ln in lines) or 1
    return {
        "sentences": len(sents),
        "avg_sentence": round(sum(len(s) for s in sents) / n, 1),
        "short_ratio": round(sum(1 for s in sents if len(s) <= 20) * 100 / n),
        "past_ratio": round(ends.count("past") * 100 / n),
        "present_ratio": round(ends.count("present") * 100 / n),
        "dialogue_ratio": round(len(dia) * 100 / (len(lines) or 1)),
        "para_sentences": round(sum(paras) / (len(paras) or 1), 1),
        "first_person_per_1k": round(len(_FIRST.findall(nar_text)) * 1000 / chars, 1),
        "tics": {label: len(p.findall(text or "")) for label, _, p in HOUSE_TICS},
    }


def _range_pts(x: float, lo: float, hi: float, full: int, slack: float) -> int:
    """범위 안이면 만점, 벗어난 만큼 깎아요 (slack만큼 벗어나면 0점)"""
    d = lo - x if x < lo else x - hi if x > hi else 0
    return max(0, round(full * (1 - d / slack)))


def match(fp: dict[str, Any], a: dict[str, Any]) -> dict[str, Any]:
    """문체 일치도 (100점). 시점 15, 시제 15, 문장 길이 15, 짧은 문장 15, 끝맺음 15, 대사 비율 15, 문단 호흡 10.
    85점 이상이면 잘 맞고, 70점 아래면 설계서에서 벗어난 거예요 (다른 문체의 글은 60점 안팎이 나와요)."""
    m = _m(a)
    items: list[dict[str, Any]] = []

    fpk = fp["first_person_per_1k"]
    if a["pov"] == "first":
        pov = min(15, round(15 * fpk / 3)), f"1인칭 대명사 1천 자당 {fpk}번 (3번 이상이면 1인칭으로 봐요)"
    else:
        pov = (15 if fpk <= 1.5 else max(0, round(15 - (fpk - 1.5) * 6))), f"1인칭 대명사 1천 자당 {fpk}번"
    items.append({"key": "pov", "label": "시점", "score": pov[0], "max": 15, "note": pov[1]})
    if a["tense"] == "present":
        t = min(15, round(15 * fp["present_ratio"] / 30)) if fp["past_ratio"] <= 50 else round(15 * max(0, 1 - (fp["past_ratio"] - 50) / 30))
        tn = f"현재형 끝맺음 {fp['present_ratio']}%, 과거형 {fp['past_ratio']}%"
    else:
        t = min(15, round(15 * fp["past_ratio"] / 35))
        tn = f"과거형 끝맺음 {fp['past_ratio']}%"
    items.append({"key": "tense", "label": "시제", "score": t, "max": 15, "note": tn})
    items.append(
        {
            "key": "length",
            "label": "문장 길이",
            "score": _range_pts(fp["avg_sentence"], m["avg_lo"], m["avg_hi"], 15, 10),
            "max": 15,
            "note": f"서술 문장 평균 {fp['avg_sentence']}자 (목표 {_fmt(m['avg_lo'])}~{_fmt(m['avg_hi'])}자)",
        }
    )
    items.append(
        {
            "key": "short",
            "label": "짧은 문장",
            "score": _range_pts(fp["short_ratio"], 0, m["short_max"], 15, 30),
            "max": 15,
            "note": f"20자 이하 {fp['short_ratio']}% (목표 {_fmt(m['short_max'])}%까지)",
        }
    )
    items.append(
        {
            "key": "endings",
            "label": "끝맺음",
            "score": _range_pts(fp["past_ratio"], 0, m["past_max"], 15, 30),
            "max": 15,
            "note": f"'~었다.' {fp['past_ratio']}% (목표 {_fmt(m['past_max'])}%까지)",
        }
    )
    items.append(
        {
            "key": "dialogue",
            "label": "대사 비율",
            "score": _range_pts(fp["dialogue_ratio"], m["dialogue_lo"], m["dialogue_hi"], 15, 25),
            "max": 15,
            "note": f"대사 줄 {fp['dialogue_ratio']}% (목표 {_fmt(m['dialogue_lo'])}~{_fmt(m['dialogue_hi'])}%)",
        }
    )
    items.append(
        {
            "key": "para",
            "label": "문단 호흡",
            "score": _range_pts(fp["para_sentences"], m["para_lo"], m["para_hi"], 10, 2.5),
            "max": 10,
            "note": f"문단 평균 {fp['para_sentences']}문장 (목표 {_fmt(m['para_lo'])}~{_fmt(m['para_hi'])}문장)",
        }
    )
    tics = {k: v for k, v in (fp.get("tics") or {}).items() if v > 2}
    return {"total": sum(i["score"] for i in items), "items": items, "tics": tics, "author": a["name"]}


def measure(text: str, a: dict[str, Any] | None) -> dict[str, Any] | None:
    if not a or not (text or "").strip():
        return None
    return match(fingerprint(text), a)


# ── 후보 만들기 (작업 'author_style') ──

AUTHOR_FIELDS = {
    "name": _STR,
    "pitch": _STR,
    "pov": {"type": "string", "enum": list(POV)},
    "tense": {"type": "string", "enum": list(TENSE)},
    "narrator": _STR,
    "endings": _STR,
    "paragraph": _STR,
    "dialogue": _STR,
    "senses": _STR,
    "inner": _STR,
    "vocabulary": _STR,
    "humor": _STR,
    "structure": _STR,
    "signatures": _arr(_STR),
    "avoid": _arr(_STR),
    "metrics": _obj({k: _INT if not k.startswith("para") else {"type": "number"} for k in METRIC_DEFAULTS}),
}
CANDIDATES_SCHEMA = _obj(
    {
        "scene": _obj({"title": _STR, "summary": _STR}),
        "candidates": _arr(_obj({"preset": _STR, **AUTHOR_FIELDS})),
    }
)

# ── 장르별 개성 카드 (웹 web/src/lib/author-presets.json과 같은 파일) ──

PRESETS: dict[str, Any] = json.loads((Path(__file__).parent / "author_presets.json").read_text(encoding="utf-8"))
MAX_PER_RUN = 5  # 한 번에 만드는 후보 수 상한 (대표의 글 후보 포함)
MAX_DRAFT = 10  # '후보 더 만들기'로 쌓을 수 있는 후보 수 상한
AUTO_COUNT = 3  # 카드를 고르지 않았을 때 만드는 후보 수


def presets_for(genre: str | None) -> list[dict[str, str]]:
    """이 장르의 개성 카드. 대표가 직접 적은 장르 이름도 가까운 기본 장르로 맞추고, 없으면 공통 카드"""
    from .genre import _base

    return PRESETS["genres"].get(_base(genre)) or PRESETS["fallback"]


def preset_by_key(key: str) -> dict[str, str] | None:
    for cards in [*PRESETS["genres"].values(), PRESETS["fallback"]]:
        for c in cards:
            if c["key"] == key:
                return c
    return None


def _card_line(c: dict[str, str]) -> str:
    return f"- [{c['key']}] {c['name']}: {c['pitch']}. 방향: {c['hint']}"

AUTHOR_SYSTEM = (
    "당신은 NORIVA의 웹소설 편집장이자 문체 설계자다. NORIVA는 한국의 역사, 설화, 민속을 뿌리로 한 웹소설을 한국어로 연재한다. "
    "작품마다 고유한 작가의 목소리를 설계하고, 그 목소리로 시험 문단을 쓴다. 실존 작가 이름을 쓰거나 실존 작가를 흉내 내지 않는다. "
    "결과는 대표가 검토하고 고칠 수 있게 쉬운 한국어로 쓴다."
)

CANDIDATES_TASK = """# 과제: 작가 스타일 후보 {count}개

이 작품을 쓸 '작가'의 문체를 서로 확실히 다른 {count}가지로 설계하라.
지금 NORIVA 작품들은 모두 3인칭 한 사람 시점, 과거형, 서술의 70~85%가 '~었다.'로 끝나고, 문단이 두 문장 안팎이며, '고개를·손끝·숨을' 같은 몸짓으로 감정을 보인다.
이 틀을 그대로 따르는 후보는 많아야 하나다. 시점, 시제, 서술자 태도, 리듬 가운데 적어도 두 가지가 후보마다 달라야 한다.
{cards}{sample_rule}{keep}
설계서 항목 (모두 쉬운 한국어로, 구체적으로)
- preset: 이 후보가 출발한 개성 카드의 key (대표의 글에서 뽑은 후보는 sample)
- name: 스타일 이름 (예: '투덜대는 1인칭 현재형'. 사람 이름이 아니다. 카드 이름을 그대로 써도 된다)
- pitch: 한 줄 소개 (독자가 읽으며 받는 느낌)
- pov: first(1인칭) / third(3인칭 한 사람 시점) / third_multi(3인칭 여러 시점) / omniscient(전지적)
- tense: past / present
- narrator: 서술자 태도 (거리, 감정 온도, 독자에게 말 거는지)
- endings: 끝맺음 습관 (어떤 어미를 많이, 어떤 걸 피하는지)
- paragraph: 문단 호흡 (한 줄 문단, 긴 문단을 언제)
- dialogue: 대사 비중과 대사를 붙이는 법
- senses: 묘사할 때 먼저 쓰는 감각, 비유의 양과 비유 재료
- inner: 인물 속마음 쓰는 법 (자유간접화법, 괄호 혼잣말, 거의 안 씀 등)
- vocabulary: 어휘 색 (고유어·한자어·요즘 말·의성의태어)
- humor: 유머의 양과 방식 (없으면 '없음')
- structure: 장면·회차 구성 습관 (회차 첫 문장, 장면 전환, 회상 쓰는 법)
- signatures: 이 작가만의 서명 기법 2~3개
- avoid: 이 작가가 쓰지 않는 표현 3~6개 (위의 흔한 틀에서 고른다)
- metrics: 서술 문장 리듬 목표값. avg_lo~avg_hi(서술 문장 평균 글자 수), short_max(20자 이하 짧은 문장 비율 상한 %), past_max('~었다.' 끝맺음 비율 상한 %. 현재형이면 20 이하),
  dialogue_lo~dialogue_hi(대사 줄 비율 %), para_lo~para_hi(문단당 평균 문장 수). 이 작가의 문체에 맞는 실제 값을 넣는다
- 작품의 어휘 난이도({level})와 장르의 분위기({genre})는 모든 후보가 지킨다

{scene_rule}
{direction}
## 작품
- 제목: {title}
- 장르: {genre}
- 톤: {tone}
- 대표 메모: {memo}
{inputs}"""

SCENE_NEW = "scene: 후보들을 비교할 '시험 장면' 하나. 승인된 스토리의 1화에서 인물의 목소리와 긴장이 함께 드러나는 장면을 골라 title과 summary(무엇이 일어나는지 3~4문장)를 적는다."
SCENE_KEEP = "scene: 시험 장면은 이미 정해져 있다. 아래 값을 그대로 적는다.\n- title: {title}\n- summary: {summary}"

PASSAGE_TASK = """# 과제: 작가 스타일 시험 문단

아래 '작가 스타일 설계서'의 목소리로 '시험 장면'을 웹소설 본문으로 써라. 공백 포함 700~900자.
대표가 여러 후보를 같은 장면으로 비교해서 고를 것이다. 설계서의 시점, 시제, 서술자 태도, 리듬 목표값, 대사 비중, 서명 기법이 한눈에 드러나게 쓴다.
제목, 설명, 메모 없이 본문만 쓴다. 대사는 따옴표로 줄을 바꾼다. 승인된 인물 이름과 설정을 따른다.

## 작가 스타일 설계서
{bible}

## 시험 장면: {scene_title}
{scene_summary}

## 작품
- 제목: {title} / 장르: {genre} / 어휘 난이도: {level}
{inputs}"""


def bible_text(a: dict[str, Any]) -> str:
    return author_block(a).replace("## 이 작품의 작가:", "### 작가:", 1).strip()


def _inputs(ctx: dict[str, Any], limit: int) -> str:
    return "".join(f"\n## 승인된 앞 단계: {label}\n{text[:limit]}\n" for label, text in ctx.get("inputs") or [])


def plan_candidates(ctx: dict[str, Any]) -> tuple[list[dict[str, str]], bool, int]:
    """(대표가 고른 카드, 대표의 글 후보가 있는지, 만들 후보 수). 카드를 안 고르면 장르 카드 중 자동으로 AUTO_COUNT개.
    '후보 더 만들기'면 쌓인 후보와 합쳐 MAX_DRAFT를 넘지 않게 줄여요."""
    sample = bool((ctx.get("sample") or "").strip())
    picked: list[dict[str, str]] = []
    for k in ctx.get("presets") or []:
        c = preset_by_key(str(k))
        if c and c not in picked:
            picked.append(c)
    picked = picked[: MAX_PER_RUN - (1 if sample else 0)]
    count = len(picked) + (1 if sample else 0) if picked else AUTO_COUNT
    room = MAX_DRAFT - len(((ctx.get("keep") or {}).get("candidates")) or [])
    count = max(1, min(count, room))
    if picked and len(picked) + (1 if sample else 0) > count:
        picked = picked[: max(0, count - (1 if sample else 0))]
    return picked, sample, count


def run_author_style(
    ctx: dict[str, Any],
    writer: Any,
    saved: dict[str, Any] | None,
    save: Callable[[dict[str, Any]], None],
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """후보를 설계하고(저장), 같은 장면을 후보마다 시험 문단으로 써요(한 개마다 저장). 저장된 것은 다시 쓰지 않아요.
    ctx['presets']: 대표가 고른 개성 카드 key, ctx['keep']: '후보 더 만들기'로 남겨 둘 지난 후보와 시험 장면."""
    from .voice import LEVELS, clamp_level, voice_of

    s = ctx["series"]
    brief = s.get("brief") or {}
    v = voice_of(s)
    level = LEVELS[clamp_level((v or {}).get("level"))]["label"]
    costs: list[dict[str, Any]] = []
    state = dict(saved or {})
    if not state.get("candidates"):
        _report(ctx, "작가 스타일 후보 설계 중")
        sample = (ctx.get("sample") or "").strip()
        keep = ctx.get("keep") or {}
        kept = [c for c in keep.get("candidates") or [] if isinstance(c, dict) and c.get("name")]
        kept_scene = keep.get("scene") if kept and isinstance(keep.get("scene"), dict) and keep["scene"].get("title") else None
        if not kept_scene:
            kept = []
        picked, has_sample, count = plan_candidates({**ctx, "keep": {"candidates": kept}})
        n_cards = count - (1 if has_sample else 0)
        if picked:
            cards = "\n## 대표가 고른 개성 카드 (카드 하나에 후보 하나, 이 순서대로)\n" + "\n".join(_card_line(c) for c in picked) + (
                "\n카드의 방향(시점, 시제, 리듬, 서명 기법)을 지키되 이 작품의 인물, 세계, 장르에 맞게 구체화한다.\n"
            )
        elif n_cards > 0:
            used = {c.get("preset") for c in kept}
            pool = [c for c in presets_for(s.get("genre")) if c["key"] not in used]
            pool = pool if len(pool) >= n_cards else presets_for(s.get("genre"))
            cards = (
                "\n## 이 장르의 개성 카드\n" + "\n".join(_card_line(c) for c in pool) +
                f"\n이 카드들 가운데 이 작품에 어울리고 서로 가장 다른 {n_cards}개를 골라 출발점으로 삼는다. "
                "카드의 방향을 지키되 이 작품의 인물, 세계, 장르에 맞게 구체화한다.\n"
            )
        else:
            cards = ""
        task = CANDIDATES_TASK.format(
            count=count,
            cards=cards,
            sample_rule=(
                "\n첫 번째 후보는 아래 '대표의 글'에서 시점, 시제, 리듬, 서술자 태도를 뽑아 만든다(내용은 쓰지 않는다). 나머지는 그것과 다르게.\n"
                f"## 대표의 글\n```\n{sample[:3000]}\n```\n"
            )
            if has_sample
            else "",
            keep=(
                "\n## 이미 만든 후보 (이것들과 겹치지 않게 새로 설계한다)\n"
                + "\n".join(f"- {c['name']}: {c.get('pitch') or ''} ({POV.get(c.get('pov'), '')}, {TENSE.get(c.get('tense'), '')})" for c in kept)
                + "\n"
            )
            if kept
            else "",
            scene_rule=SCENE_KEEP.format(**kept_scene) if kept_scene else SCENE_NEW,
            level=level,
            genre=s.get("genre") or "",
            direction=f"\n## 대표가 바라는 방향 (가장 우선)\n{ctx['direction']}\n" if ctx.get("direction") else "",
            title=s.get("title") or "",
            tone=brief.get("tone") or "",
            memo=brief.get("memo") or "",
            inputs=_inputs(ctx, 6000),
        )
        r = writer.json(AUTHOR_SYSTEM, task, CANDIDATES_SCHEMA, effort="medium", max_tokens=min(24000, 4000 + 3000 * count))
        costs.append(r.result.cost_entry())
        data = r.data if isinstance(r.data, dict) else {}
        raw = [x for x in data.get("candidates") or [] if isinstance(x, dict)][:count]
        cands = []
        known = {c["key"] for c in presets_for(s.get("genre"))} | {c["key"] for c in picked}
        for i, x in enumerate(raw):
            c = clean_author(x)
            if not c:
                continue
            key = str(x.get("preset") or "").strip()
            if has_sample and i == 0:
                key = "sample"
            elif picked and i - (1 if has_sample else 0) < len(picked):
                key = picked[i - (1 if has_sample else 0)]["key"]
            if key == "sample" or key in known:
                c["preset"] = key
            cands.append(c)
        if not cands:
            raise ValueError("작가 스타일 후보를 받지 못했어요. 잠시 뒤 다시 눌러 주세요.")
        if kept_scene:
            state["scene"] = {"title": str(kept_scene["title"])[:80], "summary": str(kept_scene.get("summary") or "")[:600]}
        else:
            scene = data.get("scene") if isinstance(data.get("scene"), dict) else {}
            state["scene"] = {"title": str(scene.get("title") or "1화의 한 장면")[:80], "summary": str(scene.get("summary") or "")[:600]}
        state["candidates"] = kept + cands
        save(state)
    total = len(state["candidates"])
    for i, c in enumerate(state["candidates"]):
        if c.get("passage") or c.get("passage_error"):
            continue
        _report(ctx, f"시험 문단 쓰는 중: {c['name']}", i, total)
        task = PASSAGE_TASK.format(
            bible=bible_text({**c, "exemplar": ""}),
            scene_title=state["scene"]["title"],
            scene_summary=state["scene"]["summary"],
            title=s.get("title") or "",
            genre=s.get("genre") or "",
            level=level,
            inputs=_inputs(ctx, 3000),
        )
        try:
            r = writer.write(AUTHOR_SYSTEM, task)
        except TruncatedError as e:
            if e.result is not None:
                costs.append(e.result.cost_entry())
            c["passage_error"] = "시험 문단이 비어서 건너뛰었어요"
            save(state)
            continue
        costs.append(r.cost_entry())
        c["passage"] = r.text.strip()
        c["match"] = measure(c["passage"], c)
        save(state)
    state["done"] = True
    return state, costs

"""작품 문체 프로필과 어휘 난이도 (문체·난이도 설정).

대표가 작품마다 정한 문체(담백체, 구어체 …)와 어휘 난이도(1~5단계)를 글 단계 과제에 넣고,
글 점검(textcheck)에 난이도 규칙을 더하고, 결과 글의 난이도를 어림해 대표에게 보여 줘요.
기준표와 어휘 사전은 voice_data.json에 있고 웹(web/src/lib/voice-data.json)과 같은 파일이에요.
난이도 어림은 글자 수와 사전만 보는 계산이라 돈이 들지 않아요 (CLAUDE.md 1-5: 그리기 전에 글로 검사).
"""

from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any

DATA: dict[str, Any] = json.loads((Path(__file__).parent / "voice_data.json").read_text(encoding="utf-8"))
STYLES: dict[str, dict[str, str]] = DATA["styles"]
LEVELS: dict[int, dict[str, Any]] = {int(k): v for k, v in DATA["levels"].items()}
MOODS: dict[str, str] = DATA["moods"]
TONES: dict[str, dict[str, str]] = DATA["tones"]
MOOD_TONE: dict[str, str] = DATA["moodTone"]
LEXICON: list[dict[str, Any]] = DATA["lexicon"]
POLITENESS = {"formal": "존댓말", "casual": "반말", "mixed": "상대에 따라 존댓말·반말"}

_NOISE = re.compile(r"^\s*(#.*|\*\s*\*\s*\*|-{3,}|={3,})\s*$")
_SENT = re.compile(r"(?<=[.!?…])[\"'”’」』)]*\s+")
_HANJA = re.compile(r"[一-鿿]")


def match_key(word: str) -> str:
    """'괴이하다'처럼 활용하는 말은 줄기('괴이')로 찾아요 (괴이한, 괴이했다)."""
    if word.endswith("스럽다"):
        return word[:-2]
    if word.endswith("하다") and len(word) > 3:
        return word[:-2]
    return word


def clamp_level(v: Any, default: int = 3) -> int:
    try:
        n = int(v)
    except (TypeError, ValueError):
        return default
    return min(5, max(1, n))


def voice_of(series: dict[str, Any] | None) -> dict[str, Any] | None:
    """작품의 문체 프로필. 설정하지 않은 작품은 None이라 예전과 똑같이 만들어요."""
    v = ((series or {}).get("brief") or {}).get("voice")
    if not isinstance(v, dict):
        return None
    out = dict(v)
    out["level"] = clamp_level(v.get("level"))
    out["style"] = v.get("style") if v.get("style") in STYLES else ""
    return out


# 어휘 세부 조정 (대표 요청 2026-12-13): 3단계(성인 문장)를 골라도 낱말이 어렵다는 독자가 있어서,
# 문장 길이와 어휘 수준을 따로 정하고, 말의 종류(한자어·전문용어/고어·무속/민속)마다 '쉽게/단계대로/그대로'를 고르고,
# 대표가 직접 '늘 쉬운 말로 바꿀 말'과 '바꾸지 말 말'을 적을 수 있게 해요. 설정하지 않은 작품은 예전과 똑같아요.
VOCAB_KINDS: dict[str, dict[str, Any]] = {
    "hanja": {"label": "한자어", "kinds": ["hanja"]},
    "jargon": {"label": "전문용어·고어", "kinds": ["archaic", "jargon"]},
    "occult": {"label": "무속·민속 말", "kinds": ["occult"]},
}
VOCAB_MODES = {"easy": "한 단계 더 쉽게", "level": "어휘 단계대로", "keep": "바꾸지 않고 그대로"}


def _pair(x: Any) -> dict[str, str] | None:
    if isinstance(x, dict):
        w, e = str(x.get("word") or "").strip(), str(x.get("easy") or "").strip()
    else:
        w, _, e = str(x or "").partition("→")
        w, e = w.strip(), e.strip()
    return {"word": w, "easy": e} if w else None


def vocab_of(voice: dict[str, Any] | None) -> dict[str, Any] | None:
    """어휘 설정을 정리해요. level은 어휘 단계(비우면 문장 단계와 같아요), modes는 종류별 방식, caps는 종류별 허용 단계."""
    if not voice:
        return None
    raw = voice.get("vocab") if isinstance(voice.get("vocab"), dict) else {}
    lv = clamp_level(raw.get("level"), voice.get("level", 3)) if raw.get("level") not in (None, "") else clamp_level(voice.get("level"))
    modes = {k: (raw.get(k) if raw.get(k) in VOCAB_MODES else "level") for k in VOCAB_KINDS}
    caps: dict[str, int] = {}
    for k, info in VOCAB_KINDS.items():
        cap = max(1, lv - 1) if modes[k] == "easy" else 5 if modes[k] == "keep" else lv
        for kind in info["kinds"]:
            caps[kind] = cap
    simplify = [p for p in (_pair(x) for x in raw.get("simplify") or []) if p][:60]
    keep = [str(w).strip() for w in raw.get("keep") or [] if str(w).strip()][:60]
    return {"level": lv, "modes": modes, "caps": caps, "simplify": simplify, "keep": keep}


def vocab_custom(voice: dict[str, Any] | None) -> bool:
    """어휘를 문장 단계와 다르게 정했는지 (안 했으면 과제 문장도 예전 그대로예요)"""
    v = vocab_of(voice)
    return bool(v) and (v["level"] != voice["level"] or any(m != "level" for m in v["modes"].values()) or bool(v["simplify"]) or bool(v["keep"]))


def analysis_vocab(voice: dict[str, Any] | None) -> dict[str, Any] | None:
    """난이도 어림에 넘길 어휘 설정. 따로 정하지 않은 작품은 None이라 결과가 예전과 같아요."""
    return vocab_of(voice) if vocab_custom(voice) else None


def with_level(voice: dict[str, Any] | None, level: int) -> dict[str, Any] | None:
    """'쉬운 글로 다시 쓰기'처럼 단계를 바꿔 쓸 때: 어휘 단계도 그 단계를 넘지 않게 맞춰요 (종류별 방식·단어 목록은 그대로)."""
    if not voice:
        return None
    out = {**voice, "level": clamp_level(level)}
    v = vocab_of(voice)
    if v and isinstance(voice.get("vocab"), dict):
        out["vocab"] = {**voice["vocab"], "level": min(v["level"], out["level"])}
    return out


def word_cap(vocab: dict[str, Any] | None, kind: str, default: int) -> int:
    """이 종류의 말을 몇 단계까지 그대로 쓰는지"""
    if not vocab:
        return default
    return int(vocab["caps"].get(kind, vocab["level"]))


def part_of(voice: dict[str, Any], part: str) -> dict[str, Any]:
    """웹툰 대사·내레이션·효과음 각각의 문체와 난이도 (비우면 작품 기본값)"""
    p = ((voice.get("parts") or {}).get(part) or {}) if isinstance(voice.get("parts"), dict) else {}
    style = p.get("style") if p.get("style") in STYLES else voice.get("style", "")
    return {"style": style, "level": clamp_level(p.get("level"), voice["level"])}


def bubble_cap(voice: dict[str, Any], part: str = "dialogue") -> int:
    lv = part_of(voice, part)["level"]
    return int(LEVELS[lv]["narration" if part == "narration" else "bubble"])


def _style_line(style: str) -> str:
    if not style:
        return "작품 톤을 따른다"
    s = STYLES[style]
    return f"{s['label']}: {s['desc']}"


def _mode_rule(field: str, mode: str, vlv: int) -> str:
    if mode == "keep":
        return "작품 분위기를 살리려고 일부러 쓰는 말이다. 쉬운 말로 바꾸지 않는다"
    return str(LEVELS[max(1, vlv - 1) if mode == "easy" else vlv][field])


def _level_lines(lv: int, voice: dict[str, Any] | None = None) -> list[str]:
    L = LEVELS[lv]
    if voice and vocab_custom(voice):
        v = vocab_of(voice)
        assert v is not None
        V = LEVELS[v["level"]]
        m = v["modes"]
        out = [
            f"- 글 난이도: 문장은 {L['label']}, 어휘는 {V['label']}",
            f"  - 문장 길이: 평균 {L['avgSentence']}자 안팎, 한 문장 {L['maxSentence']}자를 넘기지 않는다. 짧은 문장과 긴 문장을 섞고, 문장을 잘게 잘라서 쉽게 만들지 않는다",
            f"  - 어휘: {V['reader']}에 맞는 낱말을 쓴다. 문장 길이가 길어도 낱말은 이 수준을 넘기지 않는다. 같은 뜻이면 더 쉬운 우리말을 고른다",
            f"  - 한자어: {_mode_rule('hanja', m['hanja'], v['level'])}",
            f"  - 전문용어·고어: {_mode_rule('jargon', m['jargon'], v['level'])}",
        ]
        if m["occult"] != "level":
            out.append(f"  - 무속·민속 말: {'쉬운 말로 바꾸고, 꼭 필요하면 장면 속에서 뜻이 드러나게 쓴다' if m['occult'] == 'easy' else '작품 분위기를 살리려고 일부러 쓰는 말이다. 쉬운 말로 바꾸지 않는다'}")
        return out
    return [
        f"- 어휘 난이도: {L['label']} ({L['reader']})",
        f"  - 문장 길이: 평균 {L['avgSentence']}자 안팎, 한 문장 {L['maxSentence']}자를 넘기지 않는다. 짧은 문장과 긴 문장을 섞고, 문장을 잘게 잘라서 쉽게 만들지 않는다",
        f"  - 한자어: {L['hanja']}",
        f"  - 전문용어·고어: {L['jargon']}",
    ]


def hard_words_for(lv: int, limit: int = 40, genre: str | None = None, vocab: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """이 단계보다 어려운 말. 종류(무속·한자어·고어)를 번갈아 골라요.

    사전 앞쪽이 귀신·굿 같은 무속 말이라 앞에서부터 자르면 과제 문장이 무속 말로 가득 차서,
    로맨스·코믹 작품도 이야기가 호러로 끌려갔어요. 호러가 아닌 장르에는 무속 말을 넣지 않아요
    (글을 쓴 뒤 분석(analyze)은 사전 전체로 하니, 어려운 무속 말이 쓰이면 그대로 잡혀요).
    """
    from .genre import is_horror

    by_kind: dict[str, list[dict[str, Any]]] = {}
    keep = set((vocab or {}).get("keep") or [])
    for w in LEXICON:
        if w["word"] in keep:
            continue
        if w["level"] > word_cap(vocab, w.get("kind", ""), lv) and (w.get("kind") != "occult" or genre is None or is_horror(genre)):
            by_kind.setdefault(w.get("kind", ""), []).append(w)
    out: list[dict[str, Any]] = []
    # 사전이 커져서(2026-12-13, 550개쯤) 과제에는 일부만 넣어요. 실제 글에 잘 나오는 건 기준 바로 위 단계의 말이라 쉬운 단계부터 골라요
    lists = [sorted(x, key=lambda w: w["level"]) for x in by_kind.values()]
    i = 0
    while len(out) < limit and any(i < len(x) for x in lists):
        out += [x[i] for x in lists if i < len(x)]
        i += 1
    return out[:limit]


def render_voice(
    voice: dict[str, Any] | None, fmt: str, stage: str, payload: dict[str, Any] | None = None, genre: str | None = None
) -> str:
    """글 단계 과제에 붙는 '문체·난이도' 절. 프로필이 없으면 빈 문자열."""
    if not voice:
        return ""
    lv = voice["level"]
    out = ["", "## 문체·난이도 (작품 문체 프로필, 모든 회차에 적용)", f"- 문체: {_style_line(voice.get('style', ''))}"]
    out += _level_lines(lv, voice)
    if fmt == "webtoon":
        d, n, x = part_of(voice, "dialogue"), part_of(voice, "narration"), part_of(voice, "sfx")
        out += [
            f"- 대사: {_style_line(d['style'])} / {LEVELS[d['level']]['label']} / 말풍선 하나에 {bubble_cap(voice, 'dialogue')}자 이내",
            f"- 내레이션: {_style_line(n['style'])} / {LEVELS[n['level']]['label']} / 한 칸에 {bubble_cap(voice, 'narration')}자 이내",
            f"- 효과음: {_style_line(x['style'])}. 짧은 의성어·의태어로 쓴다",
            "- 위 글자 수가 지침의 말풍선 글자 수보다 우선한다. 넘치면 말풍선을 둘로 나누거나 더 짧게 쓴다.",
        ]
    vocab = vocab_of(voice)
    hard = hard_words_for(vocab["level"] if vocab else lv, 40, genre, vocab)
    if hard:
        out.append("- 이 단계에서 피하거나 쉬운 말로 바꿀 말 (꼭 써야 하면 앞뒤 문장에서 뜻이 드러나게 쓴다): " + ", ".join(f"{w['word']}→{w['easy']}" for w in hard))
    if vocab and vocab["simplify"]:
        out.append(
            "- 대표가 정한 '늘 쉬운 말로 바꿀 말' (이 말은 쓰지 않는다): "
            + ", ".join(f"{p['word']}→{p['easy']}" if p["easy"] else p["word"] for p in vocab["simplify"])
        )
    if vocab and vocab["keep"]:
        out.append("- 대표가 정한 '바꾸지 말 말' (작품 용어라 그대로 쓴다): " + ", ".join(vocab["keep"]))
    sample = (voice.get("sample") or "").strip()
    if sample:
        out += [
            "",
            "### 대표의 문체 샘플 (이 문체를 따라 쓴다)",
            "아래 글의 문장 길이, 어미, 리듬, 어휘 고르기, 묘사와 대사의 비율을 따라라. 내용과 표현을 그대로 베끼지는 마라.",
            "```",
            sample[:2000],
            "```",
        ]
    cards = [c for c in voice.get("speech") or [] if isinstance(c, dict) and (c.get("name") or "").strip()]
    if cards:
        out += ["", "### 인물 말투 카드 (대사는 반드시 이 말투로)"]
        for c in cards[:12]:
            bits = [POLITENESS.get(c.get("politeness") or "", "")]
            if c.get("dialect"):
                bits.append(f"사투리: {c['dialect']}")
            if c.get("archaic"):
                bits.append("옛말투(사극 어미)")
            if c.get("tics"):
                bits.append(f"말버릇: {c['tics']}")
            line = f"- {c['name']}: " + ", ".join(b for b in bits if b)
            if c.get("sample"):
                line += f" (예: {c['sample']})"
            out.append(line)
    gl = [g for g in voice.get("glossary") or [] if isinstance(g, dict) and g.get("term")]
    if gl:
        out += ["", "### 작품 용어 (독자에게는 눌러서 뜻이 보여요. 뜻이 바뀌게 쓰지 마라)"]
        out += [f"- {g['term']}: {g.get('meaning', '')}" for g in gl[:30]]
    scenes = [s for s in (payload or {}).get("voice_scenes") or [] if isinstance(s, dict) and s.get("scene")]
    if scenes and stage in ("manuscript", "plot", "storyboard"):
        out += ["", "### 이번 회차 장면별 문체 (이 장면만 작품 문체 대신 이것을 따른다)"]
        for s in scenes[:10]:
            style = s.get("style") if s.get("style") in STYLES else ""
            lvl = f", {LEVELS[clamp_level(s['level'])]['label']}" if s.get("level") else ""
            note = f". {s['note']}" if s.get("note") else ""
            out.append(f"- {int(s['scene'])}번째 장면: {_style_line(style)}{lvl}{note}")
    return "\n".join(out)


# 웹소설 문장 리듬 (대표 요청 2026-12-07): 난이도 1단계 작품이 '했다. 했다. 했다.'로 뚝뚝 끊기고,
# 용어를 사전처럼 풀어 쓰는 문장이 끼어들었어요. 난이도는 쉬운 말로 맞추고 문장은 자연스럽게 잇게 해요.
NOVEL_RHYTHM = [
    "난이도는 쉬운 말로 맞춘다. 문장을 잘게 잘라서 맞추지 않는다. 같은 사람이 이어서 하는 동작은 '-고, -며, -자, -다가, -는데'로 한 문장에 잇는다",
    "문장 길이를 섞는다. 20자 이하 짧은 문장을 4개 넘게 연달아 쓰지 않는다 (긴장이 가장 높은 한순간만 예외)",
    "끝맺음을 바꿔 가며 쓴다. '~었다./~였다.'로 끝나는 문장이 4개 넘게 이어지지 않게 한다",
    "낱말 뜻을 설명하는 문장('○○는 ~하는 모임이었다/사람이었다/칼이었다')을 따로 쓰지 않는다. 뜻은 대사·행동·상황으로 드러내고, 작품 용어는 독자가 눌러서 뜻을 본다",
    "'그래도·그런데·그리고' 같은 이음말은 바로 앞 문장과 이어질 때만 쓴다",
    "주어가 바뀌면 주어를 쓰고, 누가 한 말인지 헷갈리는 대사에는 말한 사람을 밝힌다",
    "인물의 버릇(시선, 손동작, 말버릇)은 한 회에 한 번까지, 나올 때마다 표현을 바꿔 쓴다",
]


def rhythm_block(habits: list[str] | None = None, author: dict[str, Any] | None = None) -> str:
    """웹소설 집필·다시 쓰기·퇴고 과제에 붙이는 '문장 리듬' 절. habits는 앞 회차와 이번 원고에서 되풀이된 표현.
    작가 스타일이 있으면 공통 숫자 규칙 대신 그 작가의 리듬 목표값을 써요 (author.author_rhythm)."""
    if author:
        from .author import author_rhythm

        rules = author_rhythm(author)
        title = f"## 문장 리듬 (작가 '{author['name']}'의 목표값)"
    else:
        rules, title = NOVEL_RHYTHM, "## 문장 리듬 (소리 내어 읽었을 때 매끄럽게)"
    out = ["", title] + [f"- {r}" for r in rules]
    if habits:
        out += ["", "### 이 작품에서 이미 여러 번 쓴 표현 (이번 회에는 쓰지 않거나 한 번만, 다른 말로)"]
        out += [f"- {h}" for h in habits[:12]]
    return "\n".join(out)


# 글 점검(textcheck)에 더하는 난이도·말투 규칙. 지침에 없어도 늘 주요(major)로 봐요.
def stage_rules(voice: dict[str, Any] | None, stage: str, fmt: str) -> list[tuple[str, str]]:
    if not voice or stage not in ("plot", "storyboard", "manuscript"):
        return []
    lv = voice["level"]
    L = LEVELS[lv]
    rules: list[tuple[str, str]] = []
    if fmt == "webtoon":
        rules.append(
            (
                "VC-1",
                f"대사는 말풍선 하나에 {bubble_cap(voice, 'dialogue')}자, 내레이션은 한 칸에 {bubble_cap(voice, 'narration')}자를 넘지 않고, "
                f"'문체·난이도' 절의 대사·내레이션 문체와 난이도를 지킨다. 넘친 대사를 note에 적는다.",
            )
        )
    else:
        vocab = vocab_of(voice)
        vocab_line = f"어휘가 {LEVELS[vocab['level']]['label']} 수준이고, " if vocab and vocab_custom(voice) else ""
        if vocab and vocab["simplify"]:
            vocab_line += "대표가 '늘 쉬운 말로 바꿀 말'로 정한 말이 쓰이지 않았고, "
        rules.append(
            (
                "VC-1",
                f"문장이 {L['label']} 기준(한 문장 {L['maxSentence']}자 이하)에 맞고, {vocab_line}"
                f"'문체·난이도' 절에서 피하라고 한 말이 앞뒤 문장에서 뜻이 드러나지 않은 채 쓰이지 않았다. 어긴 문장을 note에 적는다.",
            )
        )
    if voice.get("style") or (voice.get("sample") or "").strip():
        rules.append(("VC-2", "'문체·난이도' 절의 문체(와 대표의 문체 샘플)를 처음부터 끝까지 지킨다."))
    if any((c or {}).get("name") for c in voice.get("speech") or []):
        rules.append(("VC-3", "모든 인물 대사가 인물 말투 카드(존댓말·반말, 사투리, 옛말투, 말버릇)를 지킨다. 어긴 대사를 note에 적는다."))
    return rules


# ── 난이도 어림 (웹 lib/voice.ts의 analyzeText와 같은 계산) ─────────────────


def _r(x: float) -> float:
    return math.floor(x * 10 + 0.5) / 10


def _round(x: float) -> int:
    return int(math.floor(x + 0.5))


def sentences(text: str) -> list[str]:
    out: list[str] = []
    for ln in (text or "").splitlines():
        if not ln.strip() or _NOISE.match(ln):
            continue
        for s in _SENT.split(ln.strip()):
            s = s.strip().strip("\"'“”‘’「」『』").strip()
            if s:
                out.append(s)
    return out


def length_score(avg: float) -> float:
    t = [LEVELS[i]["avgSentence"] for i in range(1, 6)]
    if avg <= t[0]:
        return 1.0
    for i in range(1, 5):
        if avg <= t[i]:
            return i + (avg - t[i - 1]) / (t[i] - t[i - 1])
    return 5.0


def find_words(text: str) -> list[dict[str, Any]]:
    """사전에 있는 말이 글에 몇 번 나오는지 (긴 말부터 찾아 '박수무당' 안의 '무당'을 두 번 세지 않아요)"""
    rest = text or ""
    hits = []
    for w in sorted(LEXICON, key=lambda w: -len(match_key(w["word"]))):
        key = match_key(w["word"])
        n = rest.count(key)
        if n:
            hits.append({**w, "count": n})
            rest = rest.replace(key, " " * len(key))
    return hits


def analyze(text: str, target: int = 3, vocab: dict[str, Any] | None = None) -> dict[str, Any]:
    """글의 난이도 어림. score는 1.0~5.0, status는 목표보다 쉬움(easy)·맞음(ok)·어려움(hard).
    vocab(vocab_of)이 있으면 어휘는 어휘 단계로 따로 재고, 목표는 문장 단계와 어휘 단계의 가운데예요."""
    target = clamp_level(target)
    vlv = vocab["level"] if vocab else target
    goal = (target + vlv) / 2
    sents = sentences(text)
    chars = sum(len(s) for s in sents)
    avg = chars / len(sents) if sents else 0.0
    max_len = LEVELS[target]["maxSentence"]
    long = [s for s in sents if len(s) > max_len]
    words = find_words("\n".join(sents))
    per_k = 1000 / chars if chars else 0.0
    # 2단계까지의 말은 누구나 아는 말로 보고, 3단계부터 어려울수록 무겁게 세요 (1천 자당)
    density = sum(max(0, w["level"] - 2) * w["count"] for w in words) * per_k
    word_score = min(5.0, 1 + density / 3)
    hanja = len(_HANJA.findall(text or ""))
    bump = 0.5 if hanja * per_k > 2 else 0.0
    sent_score = length_score(avg)
    score = max(1.0, min(5.0, 0.5 * sent_score + 0.5 * word_score + bump))
    status = "hard" if score > goal + 0.75 else "easy" if score < goal - 0.75 else "ok"
    keep = set((vocab or {}).get("keep") or [])
    hard = sorted(
        (w for w in words if w["level"] > word_cap(vocab, w.get("kind", ""), target) and w["easy"] != w["word"] and w["word"] not in keep),
        key=lambda w: (-w["level"], -w["count"]),
    )
    flat = "\n".join(sents)
    custom = [
        {"word": p["word"], "easy": p["easy"], "level": 0, "count": flat.count(match_key(p["word"]))}
        for p in (vocab or {}).get("simplify") or []
        if p["word"] not in {w["word"] for w in hard} and flat.count(match_key(p["word"]))
    ]
    vscore = min(5.0, word_score + bump)
    out = {
        "target": target,
        "score": _r(score),
        "level": _round(score),
        "status": status,
        "sentences": len(sents),
        "avg_sentence": _r(avg),
        "long_sentences": len(long),
        "long_examples": [s[:80] for s in long[:3]],
        "hanja_chars": hanja,
        "hard_words": (custom + [{"word": w["word"], "easy": w["easy"], "level": w["level"], "count": w["count"]} for w in hard])[:20],
    }
    if vocab:
        # 어휘를 따로 정한 작품: 문장·어휘 두 칸으로 보여 줘요
        out.update(
            {
                "goal": _r(goal),
                "vocab_target": vlv,
                "sentence_score": _r(sent_score),
                "vocab_score": _r(vscore),
                "vocab_status": "hard" if vscore > vlv + 0.75 or custom else "easy" if vscore < vlv - 0.75 else "ok",
            }
        )
    return out


def bubble_checks(panels: list[dict[str, Any]], voice: dict[str, Any] | None) -> dict[str, Any] | None:
    """말풍선 결과에서 글자 수 상한을 넘은 말풍선 (대사·내레이션 따로). 고치지 않고 대표에게 보여요."""
    if not voice:
        return None
    caps = {"dialogue": bubble_cap(voice, "dialogue"), "narration": bubble_cap(voice, "narration")}
    over = []
    for p in panels:
        for b in p.get("bubbles") or []:
            part = "narration" if b.get("shape") == "narration" or b.get("speaker") == "narration" else "dialogue"
            ko = ((b.get("text") or {}).get("ko") or "").strip()
            if len(ko) > caps[part]:
                over.append({"panel": p.get("index"), "part": part, "text": ko, "chars": len(ko), "cap": caps[part]})
    all_ko = "\n".join(((b.get("text") or {}).get("ko") or "") for p in panels for b in p.get("bubbles") or [])
    return {"caps": caps, "over": over, "analysis": analyze(all_ko, part_of(voice, "dialogue")["level"], analysis_vocab(voice))}


def tone_prompt(voice: dict[str, Any] | None, mood: Any) -> str:
    """작화 톤 프리셋: 장면 분위기(mood)에 맞는 색·빛 지시 (영어). 작품에서 켠 경우에만 써요."""
    if not voice or not isinstance(mood, str) or mood not in MOODS:
        return ""
    art = voice.get("artTone") or {}
    if not isinstance(art, dict) or not art.get("on"):
        return ""
    key = (art.get("map") or {}).get(mood) or MOOD_TONE.get(mood)
    if key == "none":
        return ""
    t = TONES.get(key or "")
    return t["prompt"] if t else ""

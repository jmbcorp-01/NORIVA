"""홍보 영상 (docs/09-promo.md).

두 작업으로 나눠요. 비싼 영상은 대표가 고른 컷만 만들어요.
1. promo_shots: ① 홍보 콘티(Claude) → ② 인물 준비(웹툰은 잠근 인물 시트, 웹소설은 인물 카드를 새로 그림)
   → ③ 컷마다 정지 그림. 끝나면 대표가 스튜디오에서 컷을 골라요.
2. promo_render: ④ 고른 컷을 5초 영상으로(Kling) → ⑤ 언어별 내레이션(ElevenLabs) → ⑥ 배경음악(있으면)
   → ⑦ 언어별 영상 합치기(ffmpeg) → 대표가 보고 승인하면 작품 상세 페이지에 붙어요.

돈을 쓴 결과는 단위(콘티, 카드 한 장, 컷 한 장, 영상 한 컷, 목소리 한 줄)마다 바로 저장하고,
다시 시작하면 저장된 것은 그대로 쓰고 남은 단위만 해요 (CLAUDE.md 1-1).
"""

from __future__ import annotations

import hashlib
import io
import os
import re
import tempfile
import threading
from typing import Any, Callable

from .images import NoImageError, thumbnail
from .promo_media import CLIP_SECONDS, VIDEO_PRICE_PER_SECOND, PermanentMediaError, TTS_PRICE_PER_1K_CHARS
from .scout import ROOT_RULES
from .visual import _STR, StageInputError, _arr, _map_progress, _obj, _report

LANGS = ("en", "ko")
MAX_SHOTS = 6
MAX_CAST = 3
SITE_URL = "k-noriva.com"
# 작품 하나의 홍보 영상에 쓸 수 있는 돈 (달러). 넘을 것 같으면 시작하지 않고 대표에게 보여요 (CLAUDE.md 1-5)
DEFAULT_BUDGET_USD = float(os.environ.get("NORIVA_PROMO_BUDGET_USD", "8"))
CLIP_PRICE = CLIP_SECONDS * VIDEO_PRICE_PER_SECOND

# 작품 분위기별 내레이터와 기본 연기 지시 (web/src/lib/promo.ts의 PROMO_MOODS와 같게).
# 목소리는 ElevenLabs 공개 목소리. 대표가 스튜디오에서 분위기나 목소리를 바꿀 수 있어요 (state.voiceChoice)
MOODS: dict[str, dict[str, str]] = {
    "dark": {"en": "BQOei2tk6QCBMHQWPhbj", "ko": "ZJCNdZEjYwkOElxugmW2", "tag": "ominous, low", "end": "slow, dramatic",
             "music": "dark ambient horror, low drones, sparse percussion, slow"},
    "bright": {"en": "FzV1qDk1i6MbsuwXpJ46", "ko": "xi3rF0t7dg7uN2M0WUhr", "tag": "warm, cheerful", "end": "bright, inviting",
               "music": "light acoustic pop, warm and playful, medium tempo"},
    "comedy": {"en": "R9EZoy8pXSL8Yh4yxiew", "ko": "1W00IGEmNmwmsDeYy7ag", "tag": "playful", "end": "excited",
               "music": "quirky comedic orchestral, pizzicato, bouncy"},
    "romance": {"en": "Xu3wSNsJpZX7XVk3w9yS", "ko": "uyVNoMrnUku1dZyVEXwD", "tag": "warm, smiling", "end": "warm, inviting",
                "music": "soft romantic piano and strings, slow, emotional"},
    "action": {"en": "JJCR1UICgHnHljtvu5uF", "ko": "jB1Cifc2UQbq1gR3wnb0", "tag": "intense", "end": "dramatic, powerful",
               "music": "epic cinematic drums and brass, driving, tense"},
    "mystic": {"en": "jv41DhCf464zw0TI7I1w", "ko": "1BZBO072RKJTzZcDjRox", "tag": "calm, mysterious", "end": "slow, dramatic",
               "music": "mystical Korean traditional instruments, gayageum and daegeum, ethereal pads"},
}
DEFAULT_MOOD = "mystic"

# 분위기마다 고를 수 있는 목소리 (맨 앞이 MOODS의 기본). web/src/lib/promo-voices.json과 같은 파일이에요.
# 작품마다 이 중 하나를 골라(voicePick) 예고편마다 목소리가 달라지게 하고, 대표가 스튜디오에서 바꿀 수 있어요.
import json as _json
from pathlib import Path as _Path

VOICES: dict[str, dict[str, list[dict[str, str]]]] = _json.loads((_Path(__file__).parent / "assets" / "promo_voices.json").read_text(encoding="utf-8"))

# 장르가 예고편의 분위기를 정해요 (web/src/lib/labels.ts GENRES). 뿌리 소재가 무속·요괴여도 장르가 로맨스면 로맨스예요.
# 값은 그 장르에 어울리는 분위기 후보, 맨 앞이 기본. AI가 후보 밖을 고르면 맨 앞으로 바꿔요.
GENRE_MOODS: dict[str, list[str]] = {
    "오컬트·호러": ["dark", "mystic"],
    "사극 로맨스": ["romance"],
    "회귀·빙의 사극": ["mystic", "action", "romance", "bright"],
    "무협·액션": ["action", "mystic"],
    "현대 판타지": ["mystic", "action", "bright", "comedy", "romance"],
    "미스터리·스릴러": ["dark", "mystic", "action"],
    "코믹": ["comedy", "bright"],
    "로맨스": ["romance", "bright"],
    "로맨틱 코미디": ["comedy", "romance", "bright"],
    "로맨스 판타지": ["romance", "bright"],
    "판타지·신화": ["mystic", "action", "bright"],
    "헌터·성장 판타지": ["action", "mystic"],
    "대체역사": ["action", "mystic"],
    "드라마": ["mystic", "romance", "bright"],
    "일상·힐링": ["bright", "comedy", "romance"],
}
# 목록에 없는 장르 이름(직접 쓴 장르)은 낱말로 찾아요. 앞에 있는 것이 먼저예요.
_GENRE_WORDS: list[tuple[tuple[str, ...], list[str]]] = [
    (("로맨스", "로맨틱", "연애", "romance", "romantic", "love"), ["romance"]),
    (("코믹", "코미디", "개그", "comedy", "comic"), ["comedy", "bright"]),
    (("일상", "힐링", "slice", "healing"), ["bright", "romance", "comedy"]),
    (("무협", "액션", "전투", "action", "martial"), ["action", "mystic"]),
    (("호러", "공포", "오컬트", "horror", "occult"), ["dark", "mystic"]),
    (("스릴러", "미스터리", "추리", "thriller", "mystery"), ["dark", "mystic", "action"]),
    (("판타지", "설화", "fantasy"), ["mystic", "action", "bright", "comedy", "romance"]),
]
# 음산한 분위기에서만 쓰는 말투·음악 낱말. 다른 분위기에서 나오면 그 분위기의 기본으로 바꿔요.
_DARK_WORDS = re.compile(
    r"\b(ominous|sinister|eerie|creepy|menacing|chilling|haunt\w*|dread\w*|foreboding|horror|whisper\w*|hushed|drones?|scary|spooky"
    r"|grim|macabre|unsettling|dark\w*|fear\w*|terrif\w*|suspense\w*|heartbeat|tense)\b",
    re.I,
)


def genre_moods(genre: str | None) -> list[str]:
    """장르에 어울리는 분위기 후보 (맨 앞이 기본). 장르를 모르면 모든 분위기."""
    g = (genre or "").strip()
    if g in GENRE_MOODS:
        return list(GENRE_MOODS[g])
    low = g.lower()
    for words, moods in _GENRE_WORDS:
        if any(w in low for w in words):
            return list(moods)
    return list(MOODS)


def mood_for_genre(genre: str | None, picked: str | None) -> str:
    """AI가 고른 분위기가 장르에 맞으면 그대로, 아니면 장르의 기본 분위기."""
    allowed = genre_moods(genre)
    if picked in allowed:
        return str(picked)
    return allowed[0] if allowed[0] in MOODS else DEFAULT_MOOD


def _is_dark(text: str | None) -> bool:
    return bool(_DARK_WORDS.search(text or ""))

STYLE_LOCK = (
    "Keep the exact art style, line work, colors and character faces of the reference image. "
    "Subtle cinematic motion only, slow camera move, no cuts, no new people, no text, no letters."
)
NEGATIVE = "camera cut, scene change, new characters, text, letters, subtitles, morphing face, distorted hands, extra limbs, flicker"

PLAN_SYSTEM = ROOT_RULES + """
당신은 NORIVA의 예고편 감독이에요. 승인된 기획 자료로 쇼츠·틱톡용 세로 예고편(25~30초)의 콘티를 써요.
주 시청자는 해외 독자예요. 영어판이 기본이고 한국어판도 함께 만들어요.

콘티 원칙:
- 컷은 5~6개. 첫 컷은 3초 안에 멈춰 보게 만드는 훅이에요. 이야기의 전제(누가, 무엇이 걸렸는지)만 보여 주고 결말은 숨겨요.
- kind: "cover"는 작품 표지 그림 자체를 움직이는 컷이에요. 꼭 1개 넣어요 (보통 마지막 컷).
  "character"는 인물이 또렷하게 나오는 컷이에요. 2~3개까지만. 얼굴이 틀리기 쉬워서 많이 넣지 않아요.
  "scene"은 장소, 소품, 그림자, 손, 뒷모습처럼 얼굴이 크게 나오지 않는 컷이에요. 나머지는 이걸로 채워요.
- characters: 그 컷에 나오는 인물 이름(아래 cast의 name과 똑같이). scene 컷은 비워도 돼요.
- prompt: 그 컷의 정지 그림 지시 (영어, 60~120단어). 구도·카메라 거리·인물의 행동과 표정·장소·조명·색.
  한국의 고증을 지키고 일본·중국 요소와 섞지 않아요 (R-5). 피·노출·잔혹한 장면은 그리지 않고 분위기와 그림자로.
  글자, 간판 글씨, 로고를 그리지 않아요. cover 컷은 카메라 움직임만 적어요.
- motion: 정지 그림이 5초 동안 어떻게 움직일지 (영어, 한두 문장). 작은 움직임: 눈길, 고개, 머리카락, 촛불, 연기, 천천히 다가가는 카메라.
- narration_en: 영어 내레이션 한 줄 (12단어 이내). 번역투가 아니라 영어 예고편 말투로 처음부터 써요.
  무당, 도깨비, 굿 같은 한국 말은 살리고 처음 한 번만 짧게 풀어요 (예: "a mudang, a Korean shaman").
- narration_ko: 한국어 내레이션 한 줄 (25자 이내). 영어를 옮기지 말고 한국어 예고편 말투로.
- delivery: 그 줄을 읽는 연기 지시 (영어 1~3단어). 고른 mood에 맞춰요. 예: romance "soft, tender", "longing", "warm";
  comedy "playful", "excited"; bright "warm, cheerful"; action "intense", "urgent"; mystic "calm, mysterious"; dark "ominous, low", "whispering".
  "whispering", "ominous" 같은 음산한 말투는 mood가 dark일 때만 써요. 내레이션 글에는 넣지 않아요.
- highlight_en / highlight_ko: 자막에서 주황색으로 강조할 낱말 1~2개. 내레이션에 나오는 낱말 그대로 (문장부호 포함 가능).
- 모든 컷의 영어 내레이션을 이어 읽으면 18~22초 분량이 되게 해요.

그 밖에:
- title_en / title_ko: 화면에 크게 띄울 작품 제목. tagline_en / tagline_ko: 제목 아래 한 줄. 장르와 형식(웹툰/웹소설)을 그대로
  (예: 사극 로맨스 웹소설이면 "A Korean historical romance web novel", 호러 웹툰이면 "A Korean occult webtoon").
- cta_en / cta_ko, cta_voice_en / cta_voice_ko: 끝 화면 글씨와 읽을 말. 판매 설정으로 정해져서 비워도 돼요 (아래 '무료 안내'를 그대로 써요).
- mood: 작품 전체 분위기 하나. dark(음산·호러·스릴러), bright(밝음·일상), comedy(즐거움·코미디), romance(로맨스),
  action(액션·전투·긴장), mystic(서정·신비·설화·판타지). 목소리와 음악을 이걸로 골라요. 아래 '장르에 맞는 분위기' 중에서만 골라요.
- music: 배경음악 지시 (영어, 악기·분위기·빠르기. 가수·곡 이름은 쓰지 않아요. 노래 없이). mood에 맞게 (로맨스면 설레고 따뜻하게).

장르가 예고편의 톤을 정해요 (가장 중요):
- 작가가 고른 장르가 이 작품의 얼굴이에요. 뿌리 소재가 무속·요괴·저승이어도 장르가 로맨스면 설렘·그리움·애틋함의 예고편,
  코믹이면 유쾌한 예고편, 액션이면 박진감 있는 예고편이에요. 공포는 장르가 오컬트·호러나 미스터리·스릴러일 때만 써요.
- 호러가 아닌 장르에서는 훅도 그 장르의 훅이에요 (로맨스: 두 사람의 첫 만남, 엇갈림, 비밀; 코믹: 엉뚱한 상황).
  죽음·저주·피·비명·그림자 속 위협으로 시작하지 않아요. 컷 그림도 밝기와 색을 장르에 맞춰요 (로맨스: 따뜻한 빛, 부드러운 색).
- 승인된 자료에 어두운 사건이 있어도 예고편은 장르의 감정을 앞세워요. 어두운 사건은 갈등을 암시하는 정도로만.
- cast: 영상에 나오는 주요 인물 최대 3명. name은 ③ 인물 문서의 이름 그대로, look은 그 인물의 생김새·나이·머리·옷을 영어로 (그림 지시에 써요).
- meta_en / meta_ko: 유튜브·틱톡에 올릴 제목(60자 이내), 설명(2~3문장, 마지막에 아래 '무료 안내'와 같은 무료 조건으로 "... on NORIVA"처럼 안내. 무료 회차 수를 지어내지 않아요), 해시태그 5~8개(# 없이).
"""

_TEXTS = {"title_en": _STR, "title_ko": _STR, "tagline_en": _STR, "tagline_ko": _STR, "cta_en": _STR, "cta_ko": _STR,
          "cta_voice_en": _STR, "cta_voice_ko": _STR, "music": _STR,
          "mood": {"type": "string", "enum": list(MOODS)}}
_META = _obj({"title": _STR, "description": _STR, "hashtags": _arr(_STR)})
PLAN_SCHEMA = _obj(
    {
        **_TEXTS,
        "meta_en": _META,
        "meta_ko": _META,
        "cast": _arr(_obj({"name": _STR, "look": _STR})),
        "shots": _arr(
            _obj(
                {
                    "kind": {"type": "string", "enum": ["cover", "character", "scene"]},
                    "characters": _arr(_STR),
                    "prompt": _STR,
                    "motion": _STR,
                    "narration_en": _STR,
                    "delivery": _STR,
                    "narration_ko": _STR,
                    "highlight_en": _arr(_STR),
                    "highlight_ko": _arr(_STR),
                }
            )
        ),
    }
)


def free_cta(series: dict[str, Any] | None) -> dict[str, dict[str, str]]:
    """끝 화면 글씨와 읽을 말은 AI가 아니라 '판매 관리'의 무료 회차 설정으로 정해요 (web lib/promo.ts freeCta와 같게).
    무료 회차를 바꾸면 다음 영상 만들기 때 끝 화면과 내레이션만 다시 만들어요."""
    s = series or {}
    n = max(0, int(s.get("free_episodes") or 0))
    if s.get("is_dummy") or not s.get("paid", True):
        cta = {"en": "Read it FREE", "ko": "무료로 보기"}
        voice = {"en": "Read it free on NORIVA.", "ko": "노리바에서 무료로 만나요."}
    elif n == 0:
        cta = {"en": "Now on NORIVA", "ko": "지금 노리바에서"}
        voice = {"en": "Read it now on NORIVA.", "ko": "지금 노리바에서 만나요."}
    elif n == 1:
        cta = {"en": "Episode 1 FREE", "ko": "1화 무료"}
        voice = {"en": "Read episode one free.", "ko": "1화는 무료로 읽어요."}
    else:
        cta = {"en": f"Episodes 1–{n} FREE", "ko": f"1~{n}화 무료"}
        voice = {"en": f"The first {n} episodes are free.", "ko": f"{n}화까지 무료로 읽어요."}
    return {"cta": cta, "ctaVoice": voice}


def free_note(series: dict[str, Any] | None) -> str:
    c = free_cta(series)["cta"]
    return f'{c["en"]} / {c["ko"]}'


def align_cta(ctx: dict[str, Any], sv: "Saver") -> None:
    """콘티의 끝 화면을 지금 무료 회차 설정에 맞춰요. 바뀌었으면 끝 화면과 그 언어 내레이션만 다시 만들어져요 (컷 영상은 그대로)."""
    plan = sv.state.get("plan")
    if not plan:
        return
    want = free_cta(ctx.get("series"))
    if plan.get("cta") != want["cta"] or plan.get("ctaVoice") != want["ctaVoice"]:
        sv.update(lambda st, w=want: st["plan"].update(w))


def plan_task(ctx: dict[str, Any]) -> str:
    s = ctx["series"]
    fmt = "웹소설" if s.get("format") == "novel" else "웹툰"
    parts = [
        f"작품: {s['title']} (영어 제목: {s.get('title_en') or '없음'}) / 형식: {fmt} / 장르: {s['genre']} / 연령: {(s.get('brief') or {}).get('ageRating', '')}",
        f"소개: {s.get('logline') or ''}",
        f"영어 소개: {s.get('logline_en') or ''}",
        "",
        "## 뿌리 소재",
        *[f"- {src['name']}: {src['summary']}" for src in ctx.get("sources") or []],
    ]
    for label, text in ctx.get("inputs") or []:
        parts += ["", f"## 승인된 {label}", text[:10000]]
    if ctx.get("sheet_names"):
        parts += ["", "## 그림이 잠긴 인물 (cast의 name은 이 중에서 골라요)", *[f"- {n}" for n in ctx["sheet_names"]]]
    moods = genre_moods(s.get("genre"))
    parts += ["", f"## 장르에 맞는 분위기 (mood는 이 중에서): {', '.join(moods)}", f"장르 '{s['genre']}'의 감정과 톤으로 예고편 전체를 써요."]
    parts += ["", f"## 무료 안내 (판매 설정): {free_note(s)}"]
    if ctx.get("direction"):
        parts += ["", "## 대표의 요청 (꼭 반영)", ctx["direction"][:1000]]
    parts += ["", "표지 그림을 함께 보내요. 화풍과 주인공 모습을 표지에 맞춰 주세요.", "위 자료로 홍보 예고편 콘티를 써 주세요."]
    return "\n".join(parts)


def _tag(v: Any) -> str:
    """연기 지시는 짧은 영어 낱말만 (대괄호·이상한 글자는 빼요)."""
    t = "".join(ch for ch in str(v or "") if ch.isascii() and (ch.isalpha() or ch in " ,-")).strip(" ,-")
    return t[:40]


def _plan_from(data: dict[str, Any]) -> dict[str, Any]:
    shots = []
    for i, sh in enumerate((data.get("shots") or [])[:MAX_SHOTS]):
        shots.append(
            {
                "id": f"s{i + 1}",
                "kind": sh.get("kind") if sh.get("kind") in ("cover", "character", "scene") else "scene",
                "characters": [str(c) for c in sh.get("characters") or []][:3],
                "prompt": str(sh.get("prompt") or ""),
                "motion": str(sh.get("motion") or ""),
                "narration": {"en": str(sh.get("narration_en") or ""), "ko": str(sh.get("narration_ko") or "")},
                "delivery": _tag(sh.get("delivery")),
                "highlight": {"en": [str(x) for x in sh.get("highlight_en") or []][:2], "ko": [str(x) for x in sh.get("highlight_ko") or []][:2]},
            }
        )
    if shots and not any(s["kind"] == "cover" for s in shots):
        shots[-1]["kind"] = "cover"
    pair = lambda k: {"en": str(data.get(f"{k}_en") or ""), "ko": str(data.get(f"{k}_ko") or "")}  # noqa: E731
    meta = lambda m: {"title": str(m.get("title") or ""), "description": str(m.get("description") or ""),  # noqa: E731
                      "hashtags": [str(h).lstrip("#") for h in m.get("hashtags") or []][:8]}
    return {
        "title": pair("title"),
        "tagline": pair("tagline"),
        "cta": pair("cta"),
        "ctaVoice": pair("cta_voice"),
        "music": str(data.get("music") or ""),
        "mood": data.get("mood") if data.get("mood") in MOODS else DEFAULT_MOOD,
        "meta": {"en": meta(data.get("meta_en") or {}), "ko": meta(data.get("meta_ko") or {})},
        "cast": [{"name": str(c.get("name") or ""), "look": str(c.get("look") or "")} for c in (data.get("cast") or [])[:MAX_CAST] if c.get("name")],
        "shots": shots,
    }


class Saver:
    """여러 갈래(병렬 영상)가 같은 상태를 고쳐도 겹치지 않게 잠그고, 고칠 때마다 바로 저장해요."""

    def __init__(self, state: dict[str, Any], save: Callable[[dict[str, Any]], None]):
        self.state = state
        self._save = save
        self.lock = threading.Lock()

    def update(self, fn: Callable[[dict[str, Any]], None], cost: float = 0.0) -> None:
        with self.lock:
            fn(self.state)
            if cost:
                self.state["spent"] = round(float(self.state.get("spent") or 0) + cost, 4)
            self._save(self.state)


class BudgetError(StageInputError):
    """작품당 홍보 영상 한도를 넘게 돼요. 시작하지 않고 대표에게 보여요."""


def spent(state: dict[str, Any]) -> float:
    return float(state.get("spent") or 0)


# ── 1. promo_shots ──


def run_plan(ctx: dict[str, Any], writer: Any, sv: Saver) -> list[dict[str, Any]]:
    if sv.state.get("plan"):
        return []
    _report(ctx, "홍보 콘티 쓰는 중")
    images = [thumbnail(ctx["cover"], 1024)] if ctx.get("cover") else None
    r = writer.json(PLAN_SYSTEM, plan_task(ctx), PLAN_SCHEMA, images=images, effort="high", max_tokens=16000)
    plan = _plan_from(r.data)
    plan["mood"] = mood_for_genre(ctx["series"].get("genre"), plan["mood"])
    plan.update(free_cta(ctx["series"]))  # 끝 화면은 무료 회차 설정대로 (AI가 '1화 무료'를 지어내지 않게)
    if not plan["shots"]:
        raise ValueError("홍보 콘티에 컷이 없어요. 다시 시도해 주세요.")

    def put(st: dict[str, Any]) -> None:
        st["plan"] = plan
        st["shots"] = [dict(s) for s in plan["shots"]]

    sv.update(put, r.result.cost_usd)
    return [r.result.cost_entry()]


def _match(name: str, sheets: list[dict[str, Any]]) -> dict[str, Any] | None:
    n = name.strip().lower()
    for c in sheets:
        cn = str(c.get("name") or "").strip().lower()
        if cn and (cn == n or cn in n or n in cn):
            return c
    return None


CARD_PROMPT = (
    "Character portrait card of {name}: {look}. Upper body, three-quarter view, calm expression, plain softly lit background. "
    "Draw in exactly the same art style, line work and coloring as the reference image (the series cover)"
    "{same}. No text, no letters, no logo, no watermark."
)


def run_cast(ctx: dict[str, Any], image_factory: Callable[[], Any], media: Any, sv: Saver, redo: set[str]) -> list[dict[str, Any]]:
    """영상에 나올 인물을 준비해요. 웹툰은 잠근 인물 시트를 그대로 쓰고(돈 안 듦), 웹소설은 인물 카드를 새로 그려요."""
    plan = sv.state["plan"]
    cast = {c["name"]: c for c in sv.state.get("cast") or []}
    costs: list[dict[str, Any]] = []
    image = None
    pid = ctx["promo_id"]
    sid = ctx["series"]["id"]
    for i, c in enumerate(plan.get("cast") or []):
        name = c["name"]
        have = cast.get(name)
        # 다시 그리기는 이 작업에서 한 번만 (작업이 재시도돼도 같은 카드를 또 그리지 않아요)
        if have and have.get("image") and (name not in redo or have.get("job") == ctx["job_id"]):
            continue
        m = _match(name, ctx.get("sheets") or [])
        if m and m.get("sheet"):
            entry = {"name": name, "look": c["look"], "source": "sheet", "image": m.get("face") or m["sheet"], "sheet": m["sheet"]}
            sv.update(lambda st, e=entry: _put_cast(st, e))
            continue
        if not ctx.get("cover"):
            continue
        _report(ctx, f"인물 카드 그리는 중: {name}")
        image = image or image_factory()
        same = ", and this person must look like the main character on the cover" if i == 0 else ""
        try:
            res = image.generate(CARD_PROMPT.format(name=name, look=c["look"], same=same), seed=ctx["seed"] + 31 * i,
                                 references=[ctx["cover"]], aspect_ratio="3:4")
        except NoImageError as e:
            sv.update(lambda st, n=name, err=str(e): _put_cast(st, {"name": n, "look": c["look"], "source": "card", "error": err}))
            continue
        key = f"series/{sid}/promo/{pid}/cast/{i + 1}-{ctx['job_id'][:8]}.png"
        media.put(key, res.data, "image/png")
        costs.append(res.cost_entry())
        sv.update(lambda st, e={"name": name, "look": c["look"], "source": "card", "image": key, "job": ctx["job_id"]}: _put_cast(st, e), res.cost_usd)
    return costs


def _put_cast(st: dict[str, Any], entry: dict[str, Any]) -> None:
    cast = [c for c in st.get("cast") or [] if c.get("name") != entry["name"]]
    cast.append(entry)
    order = [c["name"] for c in (st.get("plan") or {}).get("cast") or []]
    cast.sort(key=lambda c: order.index(c["name"]) if c["name"] in order else 99)
    st["cast"] = cast


SHOT_SUFFIX = (
    " Vertical 3:4 cinematic frame. Match the art style, line work and colors of the first reference image (the series cover)."
    "{cast} No text, no letters, no logo, no watermark, no speech bubbles."
)


def run_shots(ctx: dict[str, Any], image_factory: Callable[[], Any], media: Any, sv: Saver, redo: set[str]) -> list[dict[str, Any]]:
    """컷마다 정지 그림을 한 장씩 그리고 바로 저장해요. 표지 컷은 표지를 그대로 써요 (돈 안 듦)."""
    costs: list[dict[str, Any]] = []
    shots = sv.state["shots"]
    cast = {c["name"]: c for c in sv.state.get("cast") or []}
    todo = [s for s in shots if not s.get("still") or (s["id"] in redo and s.get("job") != ctx["job_id"])]
    image = None
    pid, sid = ctx["promo_id"], ctx["series"]["id"]
    for n, s in enumerate(todo, 1):
        _report(ctx, "홍보 컷 그리는 중", n - 1, len(todo))
        if s["kind"] == "cover":
            sv.update(lambda st, i=s["id"], k=ctx["cover_key"]: _put_shot(st, i, still=k, stillError=None, clip=None, job=ctx["job_id"]))
            continue
        refs: list[bytes] = [ctx["cover"]] if ctx.get("cover") else []
        names = []
        for who in s.get("characters") or []:
            c = cast.get(who) or next((v for k, v in cast.items() if who.lower() in k.lower() or k.lower() in who.lower()), None)
            if c and c.get("image"):
                b = media.get(c["image"])
                if b:
                    refs.append(b)
                    names.append(c["name"])
        cast_note = (" The other reference images are the character cards of " + ", ".join(names) +
                     " in that order: their faces, hair and outfits must match exactly.") if names else ""
        image = image or image_factory()
        idx = int(s["id"][1:]) if s["id"][1:].isdigit() else n
        try:
            res = image.generate(s["prompt"] + SHOT_SUFFIX.format(cast=cast_note), seed=ctx["seed"] + 101 * idx,
                                 references=refs or None, aspect_ratio="3:4")
        except NoImageError as e:
            # 한 컷이 안 나오면 그 컷만 빼요 (CLAUDE.md 1-2). 대표가 다시 그리기를 누를 수 있어요
            sv.update(lambda st, i=s["id"], err=str(e): _put_shot(st, i, stillError=err))
            continue
        key = f"series/{sid}/promo/{pid}/shots/{s['id']}-{ctx['job_id'][:8]}.png"
        media.put(key, res.data, "image/png")
        costs.append(res.cost_entry())
        # 컷을 다시 그리면 전에 만든 영상은 쓰지 않아요
        sv.update(lambda st, i=s["id"], k=key: _put_shot(st, i, still=k, stillError=None, clip=None, picked=True, job=ctx["job_id"]), res.cost_usd)
    _report(ctx, "홍보 컷 그리는 중", len(todo), len(todo))
    return costs


def _put_shot(st: dict[str, Any], shot_id: str, **kw: Any) -> None:
    for s in st.get("shots") or []:
        if s["id"] == shot_id:
            for k, v in kw.items():
                if v is None:
                    s.pop(k, None)
                else:
                    s[k] = v
            if "picked" not in s and s.get("still"):
                s["picked"] = True


def run_promo_shots(ctx: dict[str, Any], writer: Any, image_factory: Callable[[], Any], media: Any, sv: Saver) -> list[dict[str, Any]]:
    payload = ctx.get("payload") or {}
    redo_shots = set(payload.get("redoShots") or [])
    redo_cast = set(payload.get("redoCast") or [])
    if payload.get("replan") and sv.state.get("planJob") != ctx["job_id"]:
        # 콘티부터 새로. 이 작업이 재시도돼도 한 번만 지워요 (이미 쓴 돈을 버리지 않게)
        def reset(st: dict[str, Any]) -> None:
            for k in ("plan", "shots", "cast", "voice", "outputs"):
                st.pop(k, None)
            st["planJob"] = ctx["job_id"]

        sv.update(reset)
    costs = run_plan(ctx, writer, sv)
    costs += run_cast(ctx, image_factory, media, sv, redo_cast)
    costs += run_shots(ctx, image_factory, media, sv, redo_shots)
    align_voice(ctx, sv)
    return costs


# ── 2. promo_render ──


def picked_shots(state: dict[str, Any]) -> list[dict[str, Any]]:
    return [s for s in state.get("shots") or [] if s.get("picked") and s.get("still")]


def voice_lines(state: dict[str, Any], lang: str) -> list[tuple[str, str]]:
    plan = state.get("plan") or {}
    lines = [(s["id"], s["narration"][lang]) for s in picked_shots(state) if s["narration"].get(lang)]
    if plan.get("title", {}).get(lang):
        lines.append(("title", plan["title"][lang]))
    cv = (plan.get("ctaVoice") or {}).get(lang) or (plan.get("cta") or {}).get(lang)
    if cv:
        lines.append(("cta", cv))
    return lines


def _line_hash(text: str) -> str:
    return hashlib.sha1(text.encode()).hexdigest()[:10]


def mood_of(state: dict[str, Any]) -> str:
    m = (state.get("voiceChoice") or {}).get("mood") or (state.get("plan") or {}).get("mood")
    return m if m in MOODS else DEFAULT_MOOD


def voice_of(state: dict[str, Any], lang: str) -> str:
    """대표가 고른 목소리 > 작품마다 고른 분위기 목소리(voicePick) > 분위기 기본 목소리 > 환경 변수 > 기본."""
    choice = (state.get("voiceChoice") or {}).get(lang)
    if choice:
        return str(choice)
    if (state.get("voiceChoice") or {}).get("mood") or (state.get("plan") or {}).get("mood"):
        pick = state.get("voicePick") or {}
        if pick.get("mood") == mood_of(state) and pick.get(lang):
            return str(pick[lang])
        return MOODS[mood_of(state)][lang]
    return os.environ.get(f"NORIVA_PROMO_VOICE_{lang.upper()}") or MOODS[DEFAULT_MOOD][lang]


def _fnv(text: str) -> int:
    """작업기와 웹이 똑같이 셈하는 작은 해시 (FNV-1a 32비트)."""
    h = 0x811C9DC5
    for b in text.encode():
        h = ((h ^ b) * 0x01000193) & 0xFFFFFFFF
    return h


def pick_voice(seed: str, mood: str, lang: str) -> str:
    """작품(홍보 영상 id)마다 그 분위기 목소리 중 하나를 골라요. 같은 작품은 늘 같은 목소리예요."""
    opts = [v["id"] for v in VOICES.get(mood, {}).get(lang) or []] or [MOODS[mood][lang]]
    return opts[_fnv(f"{seed}|{mood}|{lang}") % len(opts)]


def align_voice(ctx: dict[str, Any], sv: Saver) -> None:
    """분위기가 정해진 콘티에 작품별 목소리를 정해 둬요 (voicePick). 분위기가 바뀌면 다시 골라요.
    이미 만든 내레이션의 목소리가 그 분위기 목록에 있으면 그대로 써요 (돈을 다시 쓰지 않게)."""
    st = sv.state
    if not ((st.get("voiceChoice") or {}).get("mood") or (st.get("plan") or {}).get("mood")):
        return
    mood = mood_of(st)
    if (st.get("voicePick") or {}).get("mood") == mood:
        return
    pick: dict[str, str] = {"mood": mood}
    for lang in LANGS:
        made = (((st.get("voice") or {}).get(lang) or {}).get("_take") or {}).get("voice")
        ids = [v["id"] for v in VOICES.get(mood, {}).get(lang) or []]
        pick[lang] = made if made in ids else pick_voice(str(ctx["promo_id"]), mood, lang)
    sv.update(lambda s_, p=pick: s_.__setitem__("voicePick", p))


def voice_script(state: dict[str, Any], lang: str) -> tuple[str, list[tuple[str, str]]]:
    """한 번에 이어 읽을 대본: 줄마다 [연기 지시]를 붙여요. 대표가 분위기를 바꿨으면 그 분위기의 기본 지시로 읽어요."""
    mood = MOODS[mood_of(state)]
    override = bool((state.get("voiceChoice") or {}).get("mood"))
    delivery = {s["id"]: s.get("delivery") for s in state.get("shots") or []}
    parts = []
    lines = voice_lines(state, lang)
    for lid, text in lines:
        if lid in ("title", "cta"):
            parts.append(f"[pause] [{mood['end']}] {text}")
        else:
            tag = None if override else delivery.get(lid)
            if tag and mood_of(state) != "dark" and _is_dark(tag):
                tag = None  # 로맨스·코미디 예고편을 음산하게 읽지 않게, 그 분위기의 기본 말투로
            parts.append(f"[{tag or mood['tag']}] {text}")
    return " ".join(parts), lines


def _take_hash(state: dict[str, Any], lang: str) -> str:
    from .promo_media import TTS_MODEL

    script, _ = voice_script(state, lang)
    return _line_hash(f"{TTS_MODEL}|{voice_of(state, lang)}|{script}")


def _voice_ok(state: dict[str, Any], lang: str) -> bool:
    have = (state.get("voice") or {}).get(lang) or {}
    take = have.get("_take") or {}
    return take.get("hash") == _take_hash(state, lang) and all(lid in have for lid, _ in voice_lines(state, lang))


def estimate_render(state: dict[str, Any]) -> float:
    """아직 없는 영상 컷과, 바뀐 언어의 내레이션만 셈해요 (이미 만든 것은 다시 만들지 않아요)."""
    clips = sum(1 for s in picked_shots(state) if not s.get("clip"))
    chars = sum(len(voice_script(state, lang)[0]) for lang in LANGS if not _voice_ok(state, lang))
    return round(clips * CLIP_PRICE + chars / 1000 * TTS_PRICE_PER_1K_CHARS, 2)


def run_motion(ctx: dict[str, Any], video_factory: Callable[[], Any], media: Any, sv: Saver, parallel: int = 3) -> list[dict[str, Any]]:
    todo = [s for s in picked_shots(sv.state) if not s.get("clip")]
    if not todo:
        return []
    video = video_factory()
    pid, sid = ctx["promo_id"], ctx["series"]["id"]
    costs: list[dict[str, Any]] = []
    clock = threading.Lock()
    stop = threading.Event()

    def one(s: dict[str, Any]) -> None:
        if stop.is_set():
            return  # 다시 해도 안 되는 오류가 났으면 남은 컷은 시작하지 않아요 (CLAUDE.md 1-2)
        still = media.get(s["still"])
        if still is None:
            sv.update(lambda st, i=s["id"]: _put_shot(st, i, clipError="정지 그림을 찾지 못했어요"))
            return
        prompt = (s.get("motion") or "") + " " + STYLE_LOCK
        try:
            res = video.animate(still, prompt, NEGATIVE)
        except PermanentMediaError:
            stop.set()
            raise
        except (ValueError, TimeoutError) as e:
            # 이 컷만 못 만들었어요. 나머지는 계속하고, 합칠 때는 정지 그림을 천천히 움직여요 (CLAUDE.md 1-2)
            sv.update(lambda st, i=s["id"], err=str(e)[:300]: _put_shot(st, i, clipError=err))
            return
        key = f"series/{sid}/promo/{pid}/clips/{s['id']}-{ctx['job_id'][:8]}.mp4"
        media.put(key, res.data, "video/mp4")
        with clock:
            costs.append(res.cost_entry())
        sv.update(lambda st, i=s["id"], k=key: _put_shot(st, i, clip=k, clipError=None), res.cost_usd)

    _map_progress(ctx, parallel, one, todo, "컷을 움직이는 영상으로 만드는 중")
    return costs


def _is_tag(w: str) -> bool:
    return w.startswith("[") and w.endswith("]")


def _drop_tags(items: list[Any]) -> list[Any]:
    """[ominous, low]처럼 띄어쓰기가 있는 연기 지시도 통째로 빼요. items는 (낱말, ...) 묶음."""
    out, inside = [], False
    for it in items:
        w = it[0]
        if not inside and w.startswith("["):
            inside = not w.endswith("]")
            continue
        if inside:
            inside = not w.endswith("]")
            continue
        out.append(it)
    return out


def split_take(spans: list[tuple[str, float, float]], lines: list[tuple[str, str]], total: float) -> list[tuple[float, float, list[tuple[str, float]]]] | None:
    """한 번에 읽은 녹음을 줄마다 나눠요: (자를 시작, 끝, 그 안의 낱말과 상대 시각). 낱말 수가 안 맞으면 None."""
    spoken = _drop_tags(spans)
    counts = [len(text.split()) for _, text in lines]
    if len(spoken) != sum(counts) or not all(counts):
        return None
    groups, i = [], 0
    for n in counts:
        groups.append(spoken[i:i + n])
        i += n
    mids = [round((prev[-1][2] + nxt[0][1]) / 2, 3) for prev, nxt in zip(groups, groups[1:])]
    out = []
    for k, g in enumerate(groups):
        # 앞뒤 쉼([pause])을 길게 달고 가지 않게, 낱말 앞 0.15초·뒤 0.45초만 남기고 잘라요 (마지막 줄은 뒤 0.8초)
        lo = mids[k - 1] if k else 0.0
        hi = mids[k] if k < len(mids) else total
        a = max(lo, g[0][1] - 0.15)
        b = min(hi, g[-1][2] + (0.45 if k < len(mids) else 0.8))
        b = max(b, min(hi, g[-1][2] + 0.05))
        out.append((round(a, 3), round(b, 3), [(w, round(st - a, 3)) for w, st, _ in g]))
    return out


def _cut(src: str, start: float, end: float, out: str) -> None:
    import subprocess

    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", src, "-ss", f"{start:.3f}", "-to", f"{end:.3f}",
                    "-c:a", "libmp3lame", "-b:a", "128k", out], check=True)


def run_voice(ctx: dict[str, Any], voice_factory: Callable[[], Any], media: Any, sv: Saver) -> list[dict[str, Any]]:
    """언어마다 처음부터 끝까지 한 번에 이어 읽고(억양이 이어져요), 줄마다 잘라 컷에 붙여요.
    대본·목소리·모델이 같으면 다시 만들지 않아요. 바뀐 언어만 다시 읽어요."""
    from . import promo_render as R

    costs: list[dict[str, Any]] = []
    voice = None
    pid, sid = ctx["promo_id"], ctx["series"]["id"]
    for lang in LANGS:
        if _voice_ok(sv.state, lang):
            continue
        script, lines = voice_script(sv.state, lang)
        if not lines:
            continue
        h = _take_hash(sv.state, lang)
        _report(ctx, f"내레이션 만드는 중 ({'영어' if lang == 'en' else '한국어'})")
        voice = voice or voice_factory()
        vid = voice_of(sv.state, lang)
        res = voice.speak(script, lang, vid)
        costs.append(res.cost_entry())
        base = f"series/{sid}/promo/{pid}/voice/{lang}-{h}"
        media.put(base + ".mp3", res.data, "audio/mpeg")  # 돈을 쓴 녹음은 자르기 전에 먼저 저장 (CLAUDE.md 1-1)
        entries: dict[str, Any] = {"_take": {"text": script, "hash": h, "key": base + ".mp3", "words": [], "voice": vid, "mood": mood_of(sv.state)}}
        with tempfile.TemporaryDirectory() as tmp:
            full = os.path.join(tmp, "take.mp3")
            with open(full, "wb") as f:
                f.write(res.data)
            parts = split_take(res.extra.get("spans") or [], lines, R.audio_seconds(full))
            if parts is None:
                # 낱말 수가 안 맞으면 (드묾) 줄마다 따로 읽어요
                for lid, text in lines:
                    r1 = voice.speak(text, lang, vid)
                    costs.append(r1.cost_entry())
                    key = f"{base}-{lid}.mp3"
                    media.put(key, r1.data, "audio/mpeg")
                    words = [[w, t] for w, t in _drop_tags(r1.extra.get("words") or [])]
                    entries[lid] = {"text": text, "hash": h, "key": key, "words": words}
                    sv.update(lambda st, c=r1.cost_usd: None, r1.cost_usd)
            else:
                for (lid, text), (a, b, words) in zip(lines, parts):
                    out = os.path.join(tmp, f"{lid}.mp3")
                    _cut(full, a, b, out)
                    key = f"{base}-{lid}.mp3"
                    with open(out, "rb") as f:
                        media.put(key, f.read(), "audio/mpeg")
                    entries[lid] = {"text": text, "hash": h, "key": key, "words": [[w, t] for w, t in words]}
        sv.update(lambda st, lg=lang, e=entries: st.setdefault("voice", {}).__setitem__(lg, e), res.cost_usd)
    return costs


def music_prompt(state: dict[str, Any]) -> str:
    plan = state.get("plan") or {}
    mood = mood_of(state)
    if (state.get("voiceChoice") or {}).get("mood") or not plan.get("music") or (mood != "dark" and _is_dark(plan["music"])):
        return MOODS[mood]["music"] + ", instrumental, no vocals"
    return str(plan["music"])


def align_mood(ctx: dict[str, Any], sv: Saver) -> None:
    """예전에 장르와 다른 분위기로 정해진 콘티는 영상 만들 때 장르 분위기로 고쳐요 (목소리·음악만 다시, 컷은 그대로).
    대표가 스튜디오에서 직접 고른 분위기(voiceChoice)는 그대로 둬요."""
    plan = sv.state.get("plan")
    if not plan or (sv.state.get("voiceChoice") or {}).get("mood"):
        return
    want = mood_for_genre(ctx["series"].get("genre"), plan.get("mood"))
    if want != plan.get("mood"):
        sv.update(lambda st, m=want: st["plan"].__setitem__("mood", m))


def run_music(ctx: dict[str, Any], voice_factory: Callable[[], Any], media: Any, sv: Saver) -> list[dict[str, Any]]:
    """배경음악. 같은 지시로 만든 음악이 있으면 다시 만들지 않아요.
    키에 음악 권한이 없으면 낮은 울림으로 대신하고 그 사실을 남겨요 (권한 오류는 돈이 들지 않아서 다음에 다시 시도해요)."""
    prompt = music_prompt(sv.state)
    if sv.state.get("music") and sv.state.get("musicFor") == prompt:
        return []
    _report(ctx, "배경음악 만드는 중")
    try:
        res = voice_factory().music(prompt, 32)
    except PermanentMediaError as e:
        sv.update(lambda st, msg=str(e)[:300]: st.update({"music": None, "musicNote": msg}))
        return []
    key = f"series/{ctx['series']['id']}/promo/{ctx['promo_id']}/music-{_line_hash(prompt)}.mp3"
    media.put(key, res.data, "audio/mpeg")
    sv.update(lambda st, k=key: st.update({"music": k, "musicNote": "", "musicFor": prompt}), res.cost_usd)
    return [res.cost_entry()]


def run_compose(ctx: dict[str, Any], media: Any, sv: Saver) -> None:
    from . import promo_render as R

    st = sv.state
    plan = st["plan"]
    shots = picked_shots(st)
    with tempfile.TemporaryDirectory() as tmp:

        def local(key: str | None, name: str) -> str | None:
            if not key:
                return None
            b = media.get(key)
            if b is None:
                return None
            p = os.path.join(tmp, name)
            with open(p, "wb") as f:
                f.write(b)
            return p

        music = local(st.get("music"), "music.mp3")
        clips = {s["id"]: local(s.get("clip"), f"{s['id']}.mp4") for s in shots}
        for lang in LANGS:
            _report(ctx, f"영상 합치는 중 ({'영어' if lang == 'en' else '한국어'})")
            vo = (st.get("voice") or {}).get(lang) or {}
            scenes = []
            for s in shots:
                v = vo.get(s["id"]) or {}
                a = local(v.get("key"), f"{lang}-{s['id']}.mp3")
                secs = R.audio_seconds(a) if a else 2.5
                still = None if clips.get(s["id"]) else media.get(s["still"])
                scenes.append(R.Scene("story", R.story_duration(secs), clip=clips.get(s["id"]), still=still,
                                      words=[(w, float(t)) for w, t in v.get("words") or []] or [(w, 0.0) for w in s["narration"][lang].split()],
                                      highlight=set(s["highlight"].get(lang) or []), audio=a))
            # 제목·끝 화면은 목소리가 다 끝난 뒤에 넘어가요 (고정 길이면 긴 제목·끝 문구가 잘려요)
            ta = local((vo.get("title") or {}).get("key"), f"{lang}-title.mp3")
            ea = local((vo.get("cta") or {}).get("key"), f"{lang}-cta.mp3")
            scenes.append(R.Scene("title", R.title_duration(R.audio_seconds(ta) if ta else 0), audio=ta, audio_at=0.7))
            scenes.append(R.Scene("end", R.end_duration(R.audio_seconds(ea) if ea else 0), audio=ea, audio_at=0.55))
            promo = R.Promo(lang, plan["title"][lang] or ctx["series"]["title"], plan["tagline"][lang], plan["cta"][lang] or free_cta(ctx["series"])["cta"][lang],
                            SITE_URL, ctx["cover"], scenes, music, mood=mood_of(st))
            out = os.path.join(tmp, f"{lang}.mp4")
            seconds = R.render(promo, out, tmp)
            small = os.path.join(tmp, f"{lang}-720.mp4")
            R.small_copy(out, small)
            starts, _ = R.timeline(scenes)
            poster = R.poster(out, starts[-2] + 1.5)
            base = f"series/{ctx['series']['id']}/promo/{ctx['promo_id']}/out/{ctx['job_id'][:8]}-{lang}"
            with open(out, "rb") as f:
                media.put(base + ".mp4", f.read(), "video/mp4")
            with open(small, "rb") as f:
                media.put(base + "-720.mp4", f.read(), "video/mp4")
            media.put(base + "-poster.jpg", poster, "image/jpeg")
            o = {"video": base + ".mp4", "small": base + "-720.mp4", "poster": base + "-poster.jpg", "seconds": round(seconds, 1)}
            sv.update(lambda s_, lg=lang, o_=o: s_.setdefault("outputs", {}).__setitem__(lg, o_))


def run_promo_render(ctx: dict[str, Any], video_factory: Callable[[], Any], voice_factory: Callable[[], Any], media: Any, sv: Saver,
                     budget: float = DEFAULT_BUDGET_USD, parallel: int = 3) -> list[dict[str, Any]]:
    if not picked_shots(sv.state):
        raise StageInputError("영상으로 만들 컷이 없어요. 홍보 화면에서 컷을 골라 주세요.")
    align_mood(ctx, sv)
    align_voice(ctx, sv)
    align_cta(ctx, sv)
    need = estimate_render(sv.state)
    if spent(sv.state) + need > budget:
        raise BudgetError(f"이 작품의 홍보 영상 비용이 한도(${budget:.0f})를 넘어요: 지금까지 ${spent(sv.state):.2f}, 이번에 약 ${need:.2f}. 컷 수를 줄이거나 대표가 한도를 올려 주세요.")
    costs = run_motion(ctx, video_factory, media, sv, parallel)
    costs += run_voice(ctx, voice_factory, media, sv)
    costs += run_music(ctx, voice_factory, media, sv)
    run_compose(ctx, media, sv)
    return costs


def cover_bytes(media: Any, key: str) -> bytes | None:
    b = media.get(key) if key else None
    if b is None:
        return None
    try:
        from PIL import Image

        Image.open(io.BytesIO(b)).verify()
    except Exception:
        return None
    return b

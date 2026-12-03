"""홍보 영상용 유료 호출: 그림을 움직이는 영상(fal Kling), 내레이션·배경음악(ElevenLabs).

그림·Claude와 같이, 돈이 나간 결과가 생기는 순간 비용 장부에 한 줄을 적어요 (CLAUDE.md 1-3).
"""

from __future__ import annotations

import base64
import io
import json
import os
import time
from dataclasses import dataclass, field
from typing import Any, Protocol

from . import ledger

VIDEO_MODEL = "fal-ai/kling-video/v3/pro/image-to-video"
# 달러 / 초 (소리 없음). fal 가격표 2026-12 기준 어림값
VIDEO_PRICE_PER_SECOND = 0.112
CLIP_SECONDS = 5
# ElevenLabs는 구독 크레딧이라 호출마다 청구되지 않아요. Creator 요금제($22 / 10만 크레딧) 기준 어림값으로 적어요.
TTS_PRICE_PER_1K_CHARS = 0.22
MUSIC_PRICE_PER_MINUTE = 0.8
# 감정 표현이 좋고 [whispering] 같은 연기 지시(오디오 태그)를 알아듣는 모델 (2026-12 기준 최신)
TTS_MODEL = os.environ.get("NORIVA_PROMO_TTS_MODEL", "eleven_v4")
# 작품 분위기를 모를 때 쓰는 기본 내레이터 (서정·신비). 분위기별 목소리는 promo.MOODS
DEFAULT_VOICES = {"en": "jv41DhCf464zw0TI7I1w", "ko": "1BZBO072RKJTzZcDjRox"}


def _key(name: str) -> str:
    """비밀 값은 환경 변수, 없으면 APP_SECRETS 묶음(JSON)에서 읽어요. AWS에서는 묶음으로 들어와요."""
    v = os.environ.get(name, "")
    if v:
        return v
    try:
        return str(json.loads(os.environ.get("APP_SECRETS") or "{}").get(name) or "")
    except json.JSONDecodeError:
        return ""


class PromoNotConfiguredError(Exception):
    """키가 없어서 다시 해도 안 되는 오류. 재시도하지 않고 멈춰요 (CLAUDE.md 1-2)."""


class PermanentMediaError(Exception):
    """크레딧 부족, 권한 없음처럼 다시 해도 안 되는 오류."""


@dataclass
class MediaResult:
    data: bytes
    provider: str
    model: str
    units: dict[str, float]
    cost_usd: float
    extra: dict[str, Any] = field(default_factory=dict)
    recorded: bool = field(default=False, init=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        self.recorded = ledger.record(self._entry())

    def _entry(self) -> dict[str, Any]:
        return {"provider": self.provider, "model": self.model, "units": self.units, "cost_usd": round(self.cost_usd, 4)}

    def cost_entry(self) -> dict[str, Any]:
        return {**self._entry(), "recorded": self.recorded}


class VideoGen(Protocol):
    def animate(self, image: bytes, prompt: str, negative: str = "") -> MediaResult: ...


class Voice(Protocol):
    def speak(self, text: str, lang: str, voice: str | None = None) -> MediaResult: ...

    def music(self, prompt: str, seconds: float) -> MediaResult: ...


def _data_uri(image: bytes, max_side: int = 1280) -> str:
    from PIL import Image

    im = Image.open(io.BytesIO(image)).convert("RGB")
    im.thumbnail((max_side, max_side))
    out = io.BytesIO()
    im.save(out, "JPEG", quality=92)
    return "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode()


def _permanent(status: int, text: str) -> bool:
    t = text.lower()
    return (
        status in (401, 402, 403)
        or any(w in t for w in ("balance", "credit", "quota", "missing the permission", "invalid_api_key", "authentication_error"))
    )


def _why(text: str) -> str:
    """대표가 할 일을 쉬운 말로 (원문은 뒤에 짧게)."""
    t = text.lower()
    if "api_key_id_used_as_api_key" in t:
        return "키 ID가 들어 있어요. sk_로 시작하는 실제 키 값을 넣어 주세요 (키를 만들 때 한 번만 보여요)."
    if "invalid_api_key" in t or "authentication" in t or "unauthorized" in t:
        return "키가 맞지 않아요. AWS 비밀 값의 키를 확인해 주세요."
    if "missing the permission" in t:
        return "키에 이 기능 권한이 꺼져 있어요. 키 설정에서 권한을 켜 주세요."
    if any(w in t for w in ("balance", "credit", "quota")):
        return "크레딧이 부족해요. 충전한 뒤 다시 눌러 주세요."
    return "키와 크레딧을 확인해 주세요."


class FalVideo:
    """fal 대기열 API로 그림 한 장을 5초 영상으로 움직여요. 오래 걸려서 동기 호출 대신 대기열을 써요
    (동기 호출은 연결이 끊기면 돈은 나가고 영상은 못 받아요)."""

    def __init__(self, model: str = VIDEO_MODEL, price_per_second: float = VIDEO_PRICE_PER_SECOND, poll: float = 6, timeout: float = 900):
        import httpx

        key = _key("FAL_KEY")
        if not key:
            raise PromoNotConfiguredError("FAL_KEY가 없어 영상을 만들 수 없어요. 비밀 값에 FAL_KEY를 넣어 주세요.")
        self.model, self.price, self.poll, self.timeout = model, price_per_second, poll, timeout
        self.http = httpx.Client(timeout=120)
        self.headers = {"Authorization": f"Key {key}"}

    def animate(self, image: bytes, prompt: str, negative: str = "") -> MediaResult:
        body = {"prompt": prompt, "start_image_url": _data_uri(image), "duration": str(CLIP_SECONDS), "generate_audio": False}
        if negative:
            body["negative_prompt"] = negative
        r = self.http.post(f"https://queue.fal.run/{self.model}", json=body, headers=self.headers)
        if r.status_code >= 400:
            if _permanent(r.status_code, r.text):
                raise PermanentMediaError(f"영상 모델(fal) 오류: {_why(r.text)} ({r.status_code} {r.text[:200]})")
            r.raise_for_status()
        job = r.json()
        start = time.monotonic()
        while True:
            s = self.http.get(job["status_url"], headers=self.headers).json()
            if s.get("status") == "COMPLETED":
                break
            if time.monotonic() - start > self.timeout:
                raise TimeoutError("영상 모델이 15분 안에 끝나지 않았어요")
            time.sleep(self.poll)
        res = self.http.get(job["response_url"], headers=self.headers)
        if res.status_code >= 400:
            # 만들다 실패한 경우 (안전 필터 등). 이 컷만 빼요
            raise ValueError(f"영상을 만들지 못했어요 ({res.status_code}): {res.text[:300]}")
        url = res.json()["video"]["url"]
        data = self.http.get(url).content
        return MediaResult(data, "fal", self.model, {"seconds": CLIP_SECONDS}, CLIP_SECONDS * self.price, {"url": url})


class ElevenLabs:
    def __init__(self, voices: dict[str, str] | None = None):
        import httpx

        key = _key("ELEVENLABS_API_KEY")
        if not key:
            raise PromoNotConfiguredError("ELEVENLABS_API_KEY가 없어 내레이션을 만들 수 없어요. 비밀 값에 ELEVENLABS_API_KEY를 넣어 주세요.")
        self.voices = {**DEFAULT_VOICES, **{k: v for k, v in (voices or {}).items() if v}}
        self.http = httpx.Client(timeout=180)
        self.headers = {"xi-api-key": key}

    def speak(self, text: str, lang: str, voice: str | None = None) -> MediaResult:
        """한 번에 이어서 읽어요. extra["spans"]는 낱말별 (낱말, 시작, 끝) 초. [태그]도 낱말로 들어 있어요."""
        voice = voice or self.voices.get(lang) or self.voices["en"]
        body: dict[str, Any] = {"text": text, "model_id": TTS_MODEL}
        if TTS_MODEL == "eleven_multilingual_v2":
            body["voice_settings"] = {"stability": 0.45, "similarity_boost": 0.8, "style": 0.35}
        r = self.http.post(f"https://api.elevenlabs.io/v1/text-to-speech/{voice}/with-timestamps", headers=self.headers, json=body)
        if r.status_code >= 400:
            if _permanent(r.status_code, r.text):
                raise PermanentMediaError(f"ElevenLabs 내레이션 오류: {_why(r.text)} ({r.status_code} {r.text[:200]})")
            r.raise_for_status()
        j = r.json()
        al = j.get("alignment") or {}
        chars = len(text)
        return MediaResult(base64.b64decode(j["audio_base64"]), "elevenlabs", TTS_MODEL, {"characters": chars},
                           chars / 1000 * TTS_PRICE_PER_1K_CHARS, {"words": words_from_alignment(al), "spans": spans_from_alignment(al), "voice": voice})

    def music(self, prompt: str, seconds: float) -> MediaResult:
        ms = int(max(10, min(120, seconds)) * 1000)
        r = self.http.post("https://api.elevenlabs.io/v1/music", headers=self.headers, json={"prompt": prompt, "music_length_ms": ms})
        if r.status_code >= 400:
            if _permanent(r.status_code, r.text):
                raise PermanentMediaError(f"ElevenLabs 음악 오류: {_why(r.text)} ({r.status_code} {r.text[:200]})")
            r.raise_for_status()
        return MediaResult(r.content, "elevenlabs", "music_v1", {"seconds": ms / 1000}, ms / 60000 * MUSIC_PRICE_PER_MINUTE)


def words_from_alignment(a: dict[str, Any]) -> list[tuple[str, float]]:
    """글자별 시작 시각을 단어별 시작 시각으로 묶어요 (자막을 목소리에 맞춰 띄우려고)."""
    out: list[tuple[str, float]] = []
    cur, st = "", None
    for ch, t in zip(a.get("characters") or [], a.get("character_start_times_seconds") or []):
        if ch.isspace():
            if cur:
                out.append((cur, float(st or 0)))
            cur, st = "", None
            continue
        if st is None:
            st = t
        cur += ch
    if cur:
        out.append((cur, float(st or 0)))
    return out


def spans_from_alignment(a: dict[str, Any]) -> list[tuple[str, float, float]]:
    """낱말별 (낱말, 시작, 끝) 초. 한 번에 읽은 녹음을 줄마다 자를 때 써요."""
    out: list[tuple[str, float, float]] = []
    cur, st, en = "", None, 0.0
    ends = a.get("character_end_times_seconds") or a.get("character_start_times_seconds") or []
    for ch, t, e in zip(a.get("characters") or [], a.get("character_start_times_seconds") or [], ends):
        if ch.isspace():
            if cur:
                out.append((cur, float(st or 0), float(en)))
            cur, st = "", None
            continue
        if st is None:
            st = t
        cur += ch
        en = e
    if cur:
        out.append((cur, float(st or 0), float(en)))
    return out

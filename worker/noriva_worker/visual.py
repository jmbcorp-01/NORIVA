"""⑦ 작화, ⑧ 말풍선, ⑨ 검수 단계.

시제품(production/)의 그림 생성, 테두리 정리, 컷 품질검사, 말풍선 배치를 스튜디오 흐름에 맞게 옮겼어요.
- 입력은 스튜디오에서 승인한 콘티·화풍·인물(마크다운)이에요. 먼저 컷 목록(JSON)으로 정리한 뒤 그려요.
- 글자는 그림에 굽지 않고 레이어 데이터로 저장해요. 한국어와 영어가 같은 말풍선 위치를 써요.
- 모든 호출 비용은 cost 항목 목록으로 돌려줘서 제작비 원장에 쌓여요.
"""

from __future__ import annotations

import hashlib
import json
import re
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from typing import Any, Protocol

from .images import (
    IMAGE_MODELS, ImageGen, NoImageError, comic_page_bands, contact_sheet, continue_canvas, crop_region, hw_ratio, match_colors,
    seam_check, thumbnail, to_png, trim_border,
)
from .english import LOCALIZE_RULES, POLISH_SCHEMA, apply_line_fixes, banned_hits, banned_terms_en, glossary_text, merge_glossary, polish_task
from .llm import JSONResult
from .media import Media
from .prompts import render_guidelines
from .voice import MOODS, bubble_checks, tone_prompt, voice_of


class JSONModel(Protocol):
    def json(self, system: str, task: str, schema: dict[str, Any], images: list[bytes] | None = None, effort: str | None = None, max_tokens: int = 32000) -> JSONResult: ...


@dataclass(frozen=True)
class ArtSettings:
    candidates: int = 2  # 컷마다 그려 볼 후보 수 (04번: 2~4장)
    pass_score: int = 80
    max_panels: int = 80  # 02번 S-16: 한 화 50~70컷, 1화·시즌 마지막 화는 80컷까지
    parallel: int = 4
    check_effort: str = "medium"
    test_panels: int = 5  # 처음 작화는 대표 장면 몇 컷만 그려 승인받아요. 0이면 끝까지 그려요.
    scene_refs: bool = True  # 같은 장면의 앞 컷(합격한 그림)을 다음 컷의 참고 그림으로 넣어 이어 그려요
    zoom_check: bool = True  # 합격한 후보는 얼굴·글자·손을 원본 크기로 잘라 한 번 더 봐요
    color_match: float = 0.5  # 같은 장면 앞 컷과 색이 조금 어긋나면 이만큼 맞춰요 (0이면 끔)
    review_rounds: int = 2  # 검수를 몇 번 채점해 흔들림을 줄일지 (차이가 5점 넘으면 한 번 더)
    join_strips: bool = True  # 콘티에서 이어지는 컷으로 묶은 컷은 앞 컷 아래 끝을 이어받아 한 장처럼 그려요
    # ── 인물 일관성 (같은 얼굴·옷이 모든 컷에) ──
    face_refs: bool = True  # 인물 시트에서 정면 얼굴을 크게 잘라 '얼굴 카드'로 그림 모델과 검사에 함께 줘요 (인물마다 한 번, 검사 한 번 값)
    identity_gate: bool = True  # 인물이 시트와 다르면(K-1 주요 이상) 점수와 상관없이 불합격이에요
    identity_repair: bool = True  # 인물만 틀린 컷은 새로 그리지 않고, 그 그림에서 얼굴·머리·옷만 시트대로 고쳐 그려요 (컷마다 많아야 한 번)
    plan_model: str | None = None  # 컷 목록·이야기 연결 검사에 쓸 글 모델 (없으면 기본 모델). 예: claude-fable-5-2 시험
    check_model: str | None = None  # 컷 그림 검사에 쓸 글 모델 (없으면 기본 모델)
    # 대표 기준(2026-11-30): 인물 일관성과 스토리만 맞으면 된다. 켜면 치명 결함이 없고 인물·스토리·연속성
    # 주요 결함(BLOCKING_CODES)이 없는 컷은 점수가 낮아도 합격이에요. 구도·화풍 같은 주요 결함은 기록만 해요.
    story_first: bool = True
    story_min_score: int = 60
    # 기본 소품 일관성: 컷 목록에서 이 화에 반복해서 나오는 소품(들고 다니는 물건, 고정 장신구, 장면의 주요 물건)을 뽑아
    # 소품 카드를 한 번 그리고(작품 전체가 같이 써요), 그 소품이 나오는 컷마다 참고 그림으로 넣고 검사에서 비교해요.
    prop_cards: bool = True  # 그래도 이보다 낮으면(검사기가 이름 붙이지 못한 망가진 그림) 다시 그려요


class StageInputError(Exception):
    """앞 단계 결과가 이 단계에 맞지 않아요 (예: 작화 결과가 아닌 것을 말풍선 단계에 넣음)."""


# ── 공용 ─────────────────────────────────────────────────────────────


def _obj(props: dict[str, Any]) -> dict[str, Any]:
    return {"type": "object", "properties": props, "required": list(props), "additionalProperties": False}


_STR = {"type": "string"}
_INT = {"type": "integer"}
_NUM = {"type": "number"}
_BOOL = {"type": "boolean"}


def _arr(item: dict[str, Any]) -> dict[str, Any]:
    return {"type": "array", "items": item}


def _clip(v: Any, lo: float = 0.0, hi: float = 100.0) -> float:
    try:
        return round(max(lo, min(hi, float(v))), 1)
    except (TypeError, ValueError):
        return lo


def _same_critical(a: dict[str, Any], b: dict[str, Any]) -> bool:
    """두 후보가 같은 치명 결함(같은 규칙 코드)으로 떨어졌는지. 그렇다면 같은 지시로 또 그려도 같은 결과예요."""
    ca = {d.get("code") for d in a.get("defects") or [] if d.get("severity") == "critical"}
    cb = {d.get("code") for d in b.get("defects") or [] if d.get("severity") == "critical"}
    return bool(ca) and bool(ca & cb)


def _load_json(media: Media, key: str) -> Any:
    try:
        b = media.get(key)
        return json.loads(b) if b else None
    except Exception:
        return None


def _save_json(media: Media, key: str, data: Any) -> None:
    try:
        media.put(key, json.dumps(data, ensure_ascii=False).encode(), content_type="application/json")
    except Exception:  # 저장이 안 돼도 작업은 계속해요 (이어 그리기만 못 할 뿐)
        pass


def _report(ctx: dict[str, Any], step: str, done: int | None = None, total: int | None = None) -> None:
    fn = ctx.get("progress")
    if fn:
        fn(step, done, total)


def _map_progress(ctx: dict[str, Any], parallel: int, fn: Any, items: list[Any], step: str) -> list[Any]:
    """병렬로 돌리면서 하나 끝날 때마다 진행 상황을 남겨요. 결과는 입력 순서대로 돌려줘요."""
    out: list[Any] = [None] * len(items)
    _report(ctx, step, 0, len(items))
    pool = ThreadPoolExecutor(max_workers=max(1, parallel))
    try:
        futures = {pool.submit(fn, it): i for i, it in enumerate(items)}
        for n, f in enumerate(as_completed(futures), 1):
            out[futures[f]] = f.result()
            _report(ctx, step, n, len(items))
    except BaseException:
        # 하나가 실패하면(크레딧 부족 등) 남은 일을 시작하지 않아요. 예전에는 남은 컷을 다 그리고 검사만 실패해 돈을 버렸어요.
        pool.shutdown(wait=True, cancel_futures=True)
        raise
    pool.shutdown(wait=True)
    return out


class Costs(list):
    def add(self, entry: dict[str, Any]) -> None:
        self.append(entry)


# ── ⑦ 작화 ───────────────────────────────────────────────────────────

PLAN_SCHEMA = _obj(
    {
        "style_prompt": _STR,
        "characters": _arr(
            _obj({"id": _STR, "name": _STR, "kind": {"type": "string", "enum": ["person", "animal", "creature"]}, "appearance": _STR})
        ),
        # 장면 연속성표: 같은 장면의 컷은 모두 이 값을 똑같이 써요 (장소 배치, 빛, 인물 위치와 화면 방향, 옷·소품 상태)
        "scenes": _arr(
            _obj(
                {
                    "id": _INT,
                    "place": _STR,
                    "time_light": _STR,
                    "layout": _STR,
                    "outfits": _STR,
                    "props_state": _STR,
                    # 장면 분위기: 작품에서 작화 톤 프리셋을 켜면 분위기마다 정해 둔 색·빛을 컷 지시에 더해요
                    "mood": {"type": "string", "enum": list(MOODS)},
                }
            )
        ),
        # 이 화의 기본 소품: 소품 카드를 그려 모든 컷이 같은 모양으로 그려요
        "props": _arr(_obj({"id": _STR, "name": _STR, "owner": _STR, "description": _STR})),
        "panels": _arr(
            _obj(
                {
                    "index": _INT,
                    "scene": _INT,
                    "prop_ids": _arr(_STR),
                    "continuity": _STR,
                    "shot": _STR,
                    "camera": _STR,
                    "depth": _STR,
                    "height": {"type": "string", "enum": ["short", "normal", "long"]},
                    "gap_before": {"type": "string", "enum": ["none", "normal", "long"]},
                    # 이 컷과 다음 컷이 여백 없이 한 장의 긴 세로 그림으로 이어져요 (같은 장면 안에서만)
                    "joins_next": _BOOL,
                    # 효과 레이어: 그림 모델이 그리면 'AI 그림' 티가 나는 집중선·속도선·번쩍임은 뷰어가 직접 얹어요
                    "effect": {"type": "string", "enum": ["none", "focus", "speed", "flash"]},
                    "description": _STR,
                    # 화면낭독기용 장면 설명 (독자 화면 그림 대체텍스트). 그림 모델에는 넘기지 않아요
                    "alt": _STR,
                    "character_ids": _arr(_STR),
                    "dialogue": _arr(_obj({"speaker": _STR, "text": _STR})),
                    "sfx": _STR,
                    "avoid": _STR,
                }
            )
        ),
    }
)

PLAN_TASK = """# 과제: ⑦ 작화 준비 — 승인된 콘티를 컷 목록으로 정리

아래 승인된 콘티, 화풍 카드, 인물 설정을 그림 모델이 그대로 그릴 수 있는 컷 목록으로 바꿔라.
- panels: 콘티의 컷 순서를 지킨다. index는 1부터. 최대 {max_panels}컷.
- description: 영어로, 대본 없이도 그릴 수 있게 구체적으로(장소, 시대 고증, 조명, 구도, 자세, 표정). 글자나 말풍선은 쓰지 않는다.
  ③+ 고증 자료가 있으면 옷, 머리, 무기, 건물, 동물·요괴는 그 자료 항목의 영어 생김새 문구를 그대로 쓴다. 금지 단어 목록은 쓰지 않는다.
- alt: 그림을 볼 수 없는 독자가 화면낭독기로 듣는 장면 설명. 한국어 한두 문장(60자 안팎). 누가(인물 이름), 어디서, 무엇을 하는지, 표정·분위기를
  독자 말로 쓴다. 대사·효과음·카메라 용어(클로즈업, 로우 앵글 등)·그림 지시어는 쓰지 않고, 그림에 보이지 않는 내용이나 뒤 이야기는 미리 말하지 않는다.
- camera: 콘티의 카메라 각도를 그림 모델이 실제로 그릴 수 있는 영어 한 줄로 옮긴다. 한 컷에 카메라 생각은 하나만
  (예: low angle from knee height looking up / high angle from above the roof / over-the-shoulder from behind Suro / bird's-eye view straight down).
  · 화면 기울이기(frame tilted N degrees, Dutch angle)는 쓰지 않는다. 그림 모델이 컷 자체를 비스듬히 돌려 흰 여백이 생긴다.
    긴장감은 로우 앵글, 가까운 전경, 강한 명암으로 만든다.
  · 도(degree) 숫자, 렌즈 mm, '턱 아래에서'처럼 몸 일부에 붙인 극단적 위치는 쓰지 않는다. 그림 모델은 정확히 따르지 못하고 검사만 떨어진다.
  웹툰은 입체적인 화면이 기본이다. 콘티가 정면 눈높이를 분명히 지시한 컷만 eye level로 쓰고, 나머지는 각도와 전경·중경·배경으로 깊이를 만든다.
- depth: 앞·중간·뒤 층을 영어로(예: foreground: out-of-focus net poles; midground: Suro running; background: dry bay). 클로즈업은 배경 처리(색면, 효과선)로 쓴다.
- 이웃한 컷끼리 샷 크기와 각도를 바꿔 리듬을 만든다(같은 샷 3번 연속 금지, S-12~S-16).
- character_ids: 그 컷에 실제로 보이는 인물만.
- dialogue: 콘티의 한국어 대사를 고치지 말고 그대로. speaker는 인물 id, 내레이션은 "narration".
- effect: 연출 효과 레이어. 충격·놀람·결심의 클로즈업은 focus(집중선), 빠른 움직임·추격은 speed(속도선), 번쩍임·깨달음·초자연 현상은 flash, 그 밖에는 none.
  한 화에 열 컷 안팎만 쓴다. 효과는 뷰어가 그림 위에 따로 얹으므로 description에 집중선·속도선을 쓰지 않는다.
- sfx: 한국어 효과음, 없으면 빈 문자열. avoid: 이 컷에 보이면 안 되는 것(영어, 검사에서만 쓴다), 없으면 빈 문자열.
- characters: 등장하는 인물마다 짧은 id(영문 소문자)와 이름, kind(사람 person, 동물 animal, 용·요괴 같은 존재 creature), 모든 컷에 똑같이 쓸 영어 외모 명세(나이, 얼굴, 머리, 옷, 고정 소품). 동물도 그 컷에 보이면 character_ids에 넣는다.
- style_prompt: 화풍 카드를 영어 한 단락으로(선, 채색, 명암, 팔레트, 질감). 특정 작가 이름은 쓰지 않는다.

## 이야기가 컷 사이에서 끊기지 않게 (가장 중요)
컷은 한 장씩 따로 그려진다. 그림 모델은 앞 컷을 모르므로, 이어져야 할 것을 모두 글로 넘겨줘야 한다.
- 대본의 모든 사건과 대사를 순서대로 컷에 담는다. 빠뜨리거나 순서를 바꾸지 않는다. 한 사건의 원인과 결과(예: 소금을 쓴다 → 부적이 떨어진다)가 다른 컷이면 두 컷이 이어져 보이게 쓴다.
- scenes: 대본의 장면마다 하나(id는 1부터). 같은 장면의 모든 컷이 똑같이 쓸 영어 연속성표다.
  place: 장소와 그 안의 고정 배치(문·창·제단·항아리가 어느 쪽에 있는지), time_light: 시간대, 광원과 그 방향·색,
  layout: 인물의 위치와 화면 방향(누가 화면 왼쪽, 누가 오른쪽을 보는지. 180도 규칙: 장면 안에서 마주 보는 두 인물의 좌우를 바꾸지 않는다),
  outfits: 이 장면에서 인물마다 입은 옷·머리·고정 소품(장면 중간에 옷이 바뀌지 않는다), props_state: 장면 안에서 상태가 바뀌는 소품과 그 순서(예: salt ring intact → swept away in panel 28).
  mood: 장면 분위기 하나 (daily 일상, tense 긴장, eerie 기괴·공포, action 액션, flashback 회상, sad 슬픔, romance 설렘, comic 코믹).
- props: 이 화에서 두 컷 이상 보이거나 이야기에 꼭 필요한 기본 소품, 많아야 8개. 인물이 들고 다니는 물건(빗자루, 손전등, 칼, 자루),
  몸에 거는 고정 장신구(띠, 목걸이, 노리개), 장면의 주요 물건(항아리, 제단, 문)처럼 컷마다 모양이 같아야 하는 것만 고른다. 옷 전체와 머리 모양은 넣지 않는다.
  id(영문 소문자), name(한국어), owner(지니는 인물 id, 장면 물건이면 빈 문자열),
  description(영어, 그림 모델이 매번 똑같이 다시 그릴 수 있게 모양·크기·재질·색·개수와 붙은 위치를 긍정형으로. 예: a plain bamboo-handled broom with ONE bundle of reddish sorghum bristles bound with twine at the bottom end only).
  컷 description에서 그 소품을 쓸 때는 이 생김새와 어긋나지 않게 쓴다.
- panels.prop_ids: 그 컷에 실제로 보이는 props의 id.
- panels.scene: 그 컷이 속한 장면 id. continuity: 바로 앞 컷에서 이어지는 것을 영어 한 문장으로(인물의 위치·시선·동작의 다음 순간, 소품의 지금 상태, 빛의 변화). 장면 첫 컷은 장면이 바뀐 것을 쓴다.
- description에는 연속성표와 모순되는 내용을 쓰지 않는다(촛불이 꺼진 뒤 컷에 촛불이 켜져 있거나, 왼쪽에 있던 인물이 이유 없이 오른쪽에 있으면 안 된다).

## 이어지는 긴 세로 컷 (joins_next)
웹툰은 한 장면을 여백 없이 세로로 길게 이어 그려 시선을 아래로 끌고 가기도 한다(하늘에서 인물로 내려오는 카메라, 떨어지는 사람이나 물건, 높은 건물·긴 계단·폭포, 위의 인물과 아래의 인물을 한 공간에 잇기).
- 콘티가 이어지는 컷(이어 그림, 한 장으로 연결)으로 표시한 컷은 joins_next를 true로 한다. 표시가 없으면 위 경우에만 스스로 정하고, 그 밖에는 false.
- joins_next가 true인 컷과 다음 컷은 같은 장면이고, 다음 컷 gap_before는 "none"이다. 다음 컷 description은 앞 컷 아래 끝에서 그대로 이어지는 아래쪽 공간을 쓴다(카메라가 아래로 내려가며 보는 것).
- 한 묶음은 많아야 3컷. 대사가 많은 대화 컷, 장면이 바뀌는 곳에는 쓰지 않는다. 한 화에 많아야 서너 묶음.
"""

CHECK_SCHEMA = _obj(
    {
        "score": _INT,
        "people_count": _INT,
        "defects": _arr(
            _obj({"code": _STR, "severity": {"type": "string", "enum": ["critical", "major", "minor"]}, "note": _STR})
        ),
        # 확대 검사할 곳: 줄인 그림으로는 작은 글자·얼굴 차이·손가락을 놓쳐요. 원본에서 잘라 다시 봐요.
        "regions": _arr(
            _obj(
                {
                    "kind": {"type": "string", "enum": ["face", "text", "hand"]},
                    "character_id": _STR,
                    "x": _NUM,
                    "y": _NUM,
                    "w": _NUM,
                    "h": _NUM,
                }
            )
        ),
    }
)

ZOOM_SCHEMA = _obj(
    {
        "zoom_defects": _arr(
            _obj({"code": _STR, "severity": {"type": "string", "enum": ["critical", "major", "minor"]}, "note": _STR})
        )
    }
)

ZOOM_TASK = """# 과제: 확대 검사

앞선 검사는 줄인 그림을 봤다. 이번에는 같은 컷의 일부를 원본 크기로 잘라 붙였다. 줄인 그림에서 놓친 결함만 찾아라.
- 확대 그림 순서: {order}
- 그 뒤의 그림은 인물 시트와 얼굴 카드다: {sheet_order}
- face: 시트와 얼굴 카드(있으면 얼굴 카드가 기준)의 얼굴과 비교한다. 눈 모양·눈동자 색, 눈썹, 코, 입, 턱선, 피부색, 머리 모양과 색이 다르면 K-1 주요(major). 다른 사람처럼 보이면 치명(critical).
  얼굴이 녹거나 눈·입이 일그러졌으면 AI-05 치명.
- text: 글자처럼 보이는 획(한글·한자·알파벳·숫자, 읽을 수 없는 가짜 글자 포함)이 있으면 AI-06 치명. 단순한 붉은 무늬·문양뿐이면 결함이 아니다.
- hand: 손가락 개수, 관절, 물건을 쥔 손이 녹아 있는지. 틀리면 AI-05 치명, 어색하면 주요.
- 확실하지 않으면 적지 않는다. 결함이 없으면 빈 목록.
"""

STORY_CHECK_SCHEMA = _obj(
    {
        "panel_fixes": _arr(_obj({"index": _INT, "problem": _STR, "description": _STR, "continuity": _STR})),
        "missing_beats": _arr(_STR),
    }
)

STORY_CHECK_TASK = """# 과제: 그리기 전 이야기 연결 검사

아래는 승인된 대본·콘티와, 그것을 그림 모델용으로 옮긴 컷 목록이다. 그림을 그리기 전에(돈이 들기 전에) 글로 검사한다.
컷 목록만 보고 그린 독자가 이야기를 따라갈 수 있는지 본다.
- 대본의 사건·대사가 컷 목록에서 빠졌으면 missing_beats에 한국어로 짧게(어느 장면, 무엇).
- panel_fixes: 고쳐야 하는 컷만. problem은 한국어 한 문장.
  · 장면 연속성표(scenes)와 모순: 빛·시간, 인물 좌우 위치와 시선 방향(180도 규칙), 옷·소품 상태(이미 쓸어 버린 소금이 다시 보임 등)
  · 앞 컷과 이어지지 않음: 원인 컷 없이 결과만 나옴, 들어온 적 없는 인물이 갑자기 있음, 동작이 거꾸로 감
  · 대사를 하는 인물이 화면에 있어야 하는데 character_ids에 없음, 화면 밖 화자인데 그려지게 씀
  description과 continuity는 고친 영어 문장 전체(그대로 둘 것은 원래 문장을 그대로). 연속성표의 값을 그대로 옮겨 쓴다.
- 문제가 없으면 두 목록 모두 비운다. 컷 수와 순서는 바꾸지 않는다.

## 장면 연속성표
{scenes}

## 컷 목록
{panels}
"""

CHECK_TASK = """# 과제: 컷 그림 자동 결함 검사

첨부한 첫 번째 그림이 검사할 컷이다. 이 컷의 지시와 지침의 AI-01~AI-14, 한국 고증 규칙으로 검사하라.
그 뒤에 붙은 그림은 등장인물의 인물 시트(설정화)다. 순서는 아래 '인물 시트 순서'와 같다. {face_note} {prop_note} {master_note} {anchor_note} 컷 속 인물의 얼굴(눈 모양과 크기, 눈썹, 코, 입, 턱선, 피부색, 표식), 머리 모양과 색, 옷의 형태와 색, 고정 소품, 신발이 시트와 같은지 인물마다 하나씩 비교하라. 다르면 code K-1, 주요(major)로 누구의 무엇이 어떻게 다른지 적어라. 시트와 다른 사람처럼 보이거나 두 인물의 얼굴이 섞였으면 K-1 치명(critical)이다. 각도·표정·빛 때문에 달라 보이는 것은 결함이 아니다.
regions: 확대해서 다시 볼 곳. 보이는 인물 얼굴마다 face(character_id에 인물 id), 글자나 글자 같은 획이 있을 수 있는 곳(간판, 부적, 종이, 화면, 옷의 무늬)마다 text, 물건을 쥐거나 크게 보이는 손마다 hand. x, y, w, h는 그림 너비·높이에 대한 퍼센트(0~100, 왼쪽 위 기준). 많아야 6개.
people_count에는 사람만 센다(동물과 요괴는 빼고).
- 치명(critical): 글자·가짜 글자·한자·워터마크(간판과 부적의 글자 포함), 그림 안에 그린 컷 테두리·여백·한 장에 여러 컷(만화책 페이지처럼 보임), 인물 수가 틀림, 손·얼굴 해부학 붕괴, 일본·중국식 요소(도리이, 일본도, 기모노 등), 기존 작품과 닮음.
- 주요(major): {medium_rule}, 인물 외모가 명세와 다름, 다른 컷과 등신·화풍이 다름, AI 특유의 매끈한 광택·과한 보케·무의미한 배경 디테일.
- 구도(code C-1, 주요): 샷 크기가 분명히 다름(클로즈업을 전신으로, 와이드를 얼굴로), 카메라 방향이 반대(로우 앵글을 내려다보게), 원근·깊이 없이 인물을 정면 눈높이 가운데 세운 평면 구도(그림책·삽화식). 각도가 조금 얕거나 깊은 것, 기울기 정도, 전경 소품 크기 차이는 경미(minor)다.
  단, camera가 정면 눈높이를 지시한 컷은 평면 구도를 결함으로 보지 않는다. 'avoid'에 적힌 것이 보이면 주요다.
- 스토리(code S-1): 독자가 이 컷에서 읽는 이야기가 지시와 달라지면 주요(major)다. 엉뚱한 인물이 나오거나 빠짐, 사건이나 행동의 뜻이 바뀜(막아야 할 것을 부숨, 도망칠 장면에서 공격함), 이야기에 꼭 필요한 소품·사건이 빠짐, 감정이 반대, 'avoid'에 적힌 것이 보임. 무엇이 어떻게 다른지 적어라.
  이야기는 그대로 읽히는데 연기의 세부만 다른 것(어느 손을 드는지, 손 모양, 시선이 정확히 어디를 향하는지, 눈썹 모양, 소품의 정확한 위치)은 경미(minor)다.
- 경미(minor): 그 밖에 고치면 좋은 것.
score는 0~100, 그대로 연재할 수 있을 때만 80 이상. 결함마다 code에 지침 규칙 코드(예: AI-03, R-5)를 적어라.
인물마다 '절대 그리면 안 되는 것(never)'이 보이면 치명(critical)이다.

## 이 컷
{panel}
{scene}

## 등장인물 외모 명세
{cast}

## 인물 시트 순서
{sheet_order}

## 화풍
{style}
{research}"""


# 플랫폼 공통 화풍 바탕: 작품 화풍 카드보다 앞에 붙여 "웹툰 디지털 채색"에서 벗어나지 않게 해요.
# 맞는 모습만 긍정형으로 써요. "Not watercolor…" 같은 부정문은 그림 모델이 오히려 그 모양을 떠올리게 하고,
# 우리가 쓰는 편집형 모델(nano-banana, seedream)은 부정 지시를 따로 받지 않아요.
WEBTOON_BASE = (
    "Korean webtoon (manhwa) digital illustration for vertical-scroll smartphone reading: clean confident digital lineart, "
    "flat cel shading with one or two shadow tones and crisp highlights, saturated digital colors, smooth flat digital surfaces, "
    "simplified painted backgrounds, crisp vector-clean edges like a top-ranked serialized webtoon."
)

_FINISH = "Polished, confident, professional finish of a top-ranked serialized Korean webtoon, with readable silhouettes and clean faces."

# 화풍 후보의 그리는 방식(medium)별 바탕. 대표가 수채·수묵 결의 참고작을 고르면 셀 채색 바탕과 충돌하지 않게 바꿔요.
BASES = {
    "cel": WEBTOON_BASE,
    "painterly": (
        "Korean webtoon (manhwa) digital painting for vertical-scroll smartphone reading: confident clean lineart with thick-thin variation, "
        "soft digitally painted shading with controlled gradients, clear readable silhouettes and faces, atmospheric painted backgrounds. " + _FINISH
    ),
    "ink": (
        "Korean webtoon (manhwa) digital illustration with modern ink-wash (sumuk) rendering for vertical-scroll smartphone reading: "
        "bold expressive brush lineart with strong thick-thin variation, restrained muted palette with one or two accent colors, "
        "ink bleed and wash only in backgrounds and effects, faces clean and readable. " + _FINISH
    ),
}


MEDIUM_RULE = {
    "cel": "한국 웹툰 디지털 셀 채색이 아닌 화풍(수채화, 종이 질감, 잉크 해칭, 서양 그래픽노블, 그림책, 실사)",
    "painterly": "작품이 고른 브러시 디지털 채색과 다른 화풍(그림책, 동화풍 수채, 종이 질감, 실사, 서양 그래픽노블). 브러시 결과 붓 터치는 고른 화풍이라 결함이 아니다",
    "ink": "작품이 고른 현대 수묵·먹선 웹툰 화풍과 다른 화풍(그림책, 동화풍, 실사, 서양 그래픽노블, 매끈한 3D). 먹선의 굵기 변화, 붓 질감, 먹 번짐, 드라이 브러시는 고른 화풍이라 결함이 아니다",
}


def medium_rule(medium: Any) -> str:
    return MEDIUM_RULE.get(medium if isinstance(medium, str) else "cel", MEDIUM_RULE["cel"])


def base_for(medium: Any) -> str:
    return BASES.get(medium if isinstance(medium, str) else "cel", WEBTOON_BASE)


# 콘티의 컷 높이 → 그림 비율. 웹툰은 가로로 넓은 컷과 세로로 긴 컷이 섞여야 리듬이 생겨요.
ASPECT = {"short": "4:3", "normal": "3:4", "long": "9:16"}


def choose_test_panels(panels: list[dict[str, Any]], n: int) -> list[int]:
    """시험 컷: 첫 컷과 마지막 컷, 그리고 인물이 나오는 컷을 고르게 섞어 n개."""
    if n <= 0 or len(panels) <= n:
        return [p["index"] for p in panels]
    if n == 1:
        return [panels[0]["index"]]
    picked = [panels[0]["index"], panels[-1]["index"]]
    if n == 2:
        return picked
    people = [p for p in panels[1:-1] if p.get("character_ids")] or panels[1:-1]
    need = n - 2
    step = len(people) / need
    for k in range(need):
        idx = people[int(k * step + step / 2)]["index"]
        if idx not in picked:
            picked.append(idx)
    return sorted(picked)


def rhythm_warnings(panels: list[dict[str, Any]]) -> list[str]:
    """같은 샷 크기가 3컷 넘게 이어지거나, 각도가 정면 눈높이로만 이어지는 구간을 찾아요 (S-12~S-14)."""
    out: list[str] = []
    run = 1
    for i in range(1, len(panels)):
        same = (panels[i].get("shot") or "").strip().lower() == (panels[i - 1].get("shot") or "").strip().lower()
        run = run + 1 if same else 1
        if run == 3:
            out.append(f"{panels[i - 2]['index']}~{panels[i]['index']}컷: 같은 샷({panels[i].get('shot', '')})이 3번 이어져요")
    flat = 0
    for p in panels:
        cam = (p.get("camera") or "").lower()
        flat = flat + 1 if (not cam or "eye level" in cam or "eye-level" in cam) else 0
        if flat == 4:
            out.append(f"{p['index']}컷 근처: 정면 눈높이 컷이 4번 이어져 화면이 평면적이에요")
    return out


def _panel_prompt(
    style: str,
    panel: dict[str, Any],
    cast: list[dict[str, Any]],
    sheet_cast: list[dict[str, Any]] | bool,
    extra: str,
    n_masters: int = 0,
    base: str = WEBTOON_BASE,
    part_refs: list[dict[str, Any]] | None = None,
    scene: str = "",
    anchor_ref: int = 0,
    join_ref: int = 0,
    face_cast: list[dict[str, Any]] | None = None,
) -> str:
    sheet_offset = n_masters
    face_cast = face_cast or []
    if isinstance(sheet_cast, bool):  # 예전 호출: 모든 인물에 시트가 있으면 True
        sheet_cast = list(cast) if sheet_cast else []
    humans = [c for c in cast if kind_of(c) == "person"]
    others = [c for c in cast if kind_of(c) != "person"]
    parts = [
        base,
        f"One single webtoon panel, {panel['shot']} shot: one continuous scene filling the whole frame edge to edge, full-bleed artwork.",
        f"Camera: {camera_text(panel['camera'])}." if panel.get("camera") else "",
        "The panel edges are perfectly straight and horizontal: the artwork fills the whole rectangle with no rotated frame and no empty corners.",
        f"Depth: {panel['depth']}." if panel.get("depth") else "",
        "Dynamic cinematic webtoon composition with clear perspective and depth, not a flat centered storybook layout.",
        panel["description"],
        f"Scene continuity (identical in every panel of this scene): {scene}" if scene else "",
        f"Continuing from the previous panel: {panel['continuity']}" if (panel.get("continuity") or "").strip() else "",
        (
            f"Reference image {anchor_ref} is the previous panel of this same scene: keep the same location layout, lighting, time of day, "
            "outfits, hairstyles, prop states and the same side of the frame for each character. Change only the camera and the moment "
            "as described here; do not copy its composition. Faces and character designs come only from the design sheets and face "
            "close-ups, never from this previous panel."
        )
        if anchor_ref
        else "",
        (
            f"Reference image {join_ref} is the canvas to paint on: this panel is the lower part of one tall, continuous vertical webtoon "
            "strip. The top part of that canvas is the bottom edge of the previous panel and the rest is blank white. Return the whole "
            "canvas: keep its top part exactly as it is, and continue the same artwork seamlessly downward to fill the blank area, as the "
            "camera moves down through the same space. No border, gutter, line or color break between the top part and the new area."
        )
        if join_ref
        else "",
        ("Characters: " + " | ".join(
            # 금지 목록은 검사에서만 써요. 그림 지시에 금지 단어를 넣으면 오히려 그 모양을 떠올려요.
            f"{c['name']}: {c['appearance']}" for c in cast
        )) if cast else "",
        (
            " ".join(
                f"Reference image {i + 1 + sheet_offset} is the design sheet for {c['name']}: match face shape, hairstyle, "
                "hair color, outfit cut and colors, props and footwear exactly."
                for i, c in enumerate(sheet_cast)
            )
            + " Use the references only for character design; do not copy their layout, pose or background."
        )
        if sheet_cast
        else "",
        (
            " ".join(
                f"Reference image {i + 1 + sheet_offset + len(sheet_cast)} is the approved face close-up of {c['name']}: draw {c['name']} "
                "as this exact same person in every angle and expression (same eye shape and size, eyebrows, nose, mouth, jawline, "
                "skin tone, hairline and any mark), only turned and lit as the panel needs."
                for i, c in enumerate(face_cast)
            )
            + (" Each character keeps their own face; never blend faces between characters." if len(face_cast) > 1 else "")
        )
        if face_cast
        else "",
        (
            f"Reference image(s) 1-{n_masters} are this series' approved style masters: match their line weight, cel shading, "
            "palette and finish exactly, but not their characters, layout or content."
        )
        if n_masters
        else "",
        (f"Exactly {len(humans)} visible person(s)." if humans else "No people in this panel.")
        + (" Also visible: " + ", ".join(c["name"] for c in others) + "." if others else ""),
        f"Style: {style}",
        "Clean artwork only: motion lines, focus lines and flashes are added later as a separate layer." if panel.get("effect") in ("focus", "speed", "flash") else "",
        "Signs, papers and talismans are blank or carry only simple abstract red marks."
        " No text, letters, speech bubbles, signature or watermark anywhere.",
        (
            " ".join(
                (
                    f"Reference image {i + 1 + n_masters + len(sheet_cast) + len(face_cast)} is the approved{'' if p.get('key') else ', period-accurate'} "
                    + {"attire": f"costume of {p['owner_name']}: dress them in exactly this cut of clothing",
                       "hair": f"hairstyle and headwear of {p['owner_name']}: copy exactly this hair construction"}.get(
                           p.get("kind", "object"), f"design of {p['name']}" + (f" ({p['owner_name']})" if p.get("owner_name") else "") + ": whenever it appears in this panel draw exactly this shape, count, colors and fittings")
                    + "."
                    + (" Where the design sheet differs from this reference, follow this reference." if p.get("overrides") else "")
                )
                for i, p in enumerate(part_refs)
            )
            + " Do not add these objects if the panel does not call for them."
        )
        if part_refs
        else "",
        f"Director's note: {extra}" if extra else "",
    ]
    return " ".join(p for p in parts if p)


_TILT = re.compile(r"[,;]?\s*(?:with\s+)?(?:the\s+)?(?:frame|camera|shot|horizon)?\s*(?:tilted|tilt|canted|dutch[- ]angle(?:d)?)[^,;.]*", re.I)
_DEGREES = re.compile(r"\s*\(?\b\d{1,2}\s*(?:-|\s)?(?:degrees?|°)\)?", re.I)


def camera_text(camera: str) -> str:
    """예전 컷 목록의 '화면 N도 기울임' 지시를 지워요. 그림 모델이 컷 자체를 돌려 흰 여백이 생겼어요 (비교 시험)."""
    out = _DEGREES.sub("", _TILT.sub("", camera or "")).strip(" ,;.")
    return re.sub(r"\s{2,}", " ", out) or (camera or "")


_ANIMAL = re.compile(
    r"\b(cow|ox|bull|calf|cattle|horse|pony|dog|puppy|cat|tiger|fox|wolf|deer|rabbit|bird|crow|magpie|crane|fish|snake|pig|goat|bear)\b",
    re.I,
)
_CREATURE = re.compile(r"\b(dragon|serpent|spirit|ghost|goblin|dokkaebi|monster|beast|demon|imugi)\b", re.I)


def kind_of(c: dict[str, Any]) -> str:
    """사람·동물·요괴 구분. 예전 결과처럼 kind가 없으면 이름과 외모 명세로 짐작해요."""
    if c.get("kind") in ("person", "animal", "creature"):
        return c["kind"]
    # 외모 명세는 앞 세 단어만 봐요 ("old man leading a cow"를 소로 착각하지 않게)
    head = " ".join((c.get("appearance") or "").split()[:3])
    text = f"{c.get('id', '')} {c.get('name', '')} {head}"
    if _CREATURE.search(text):
        return "creature"
    if _ANIMAL.search(text) or re.search(r"소\)|\(.*소|누렁소|황소|호랑이", c.get("name", "")):
        return "animal"
    return "person"


MAX_SHEETS = 4  # 한 컷에 넣는 인물 시트 수
MAX_REFS = 5  # 화풍 마스터 + 인물 시트 합계
MAX_PART_REFS = 3  # ④+에서 잠근 소품(칼·도구) 그림. 시트에 작게 그려져 모양이 흐려지는 걸 막아요
MAX_FACE_REFS = 3  # 한 컷에 넣는 얼굴 카드 수 (사람 인물만)
# 참조 그림 총수 한도. 우리가 쓰는 편집형 모델(nano-banana-pro, seedream)은 10장 넘게 받지만,
# 많을수록 각 그림을 덜 따라가요. 화풍 마스터 + 시트 + 얼굴 카드 + 앞 컷까지 이만큼이면 충분해요.
MAX_ALL_REFS = 9

FACE_SCHEMA = _obj({"found": _BOOL, "x": _NUM, "y": _NUM, "w": _NUM, "h": _NUM})

FACE_TASK = """# 과제: 인물 시트에서 얼굴 찾기

첨부한 그림은 {name}의 인물 시트(설정화)다. 이 인물의 **정면, 무표정(또는 가장 차분한 표정) 얼굴**이 가장 크게 그려진 곳 하나를 찾아라.
얼굴 클로즈업이 따로 있으면 그것을, 없으면 정면 전신 그림의 머리를 고른다.
x, y, w, h는 그림 너비·높이에 대한 퍼센트(0~100, 왼쪽 위 기준)이고, 머리카락과 머리 장식, 턱 아래 목까지 넉넉히 넣는다.
정면 얼굴이 없으면 found=false.
"""


def face_card_key(sheet_key: str) -> str:
    """시트마다 얼굴 카드 저장 위치가 하나예요. 시트가 바뀌면(다른 키) 새로 만들어요."""
    base = sheet_key.rsplit(".", 1)[0]
    return f"{base}-face.png"


def make_face_card(llm: "JSONModel", system: str, media: Media, c: dict[str, Any], effort: str,
                   costs: list[dict[str, Any]]) -> str | None:
    """인물 시트에서 정면 얼굴을 찾아 잘라 저장해요. 이미 있으면 그대로 써요 (검사 값은 인물마다 한 번).

    찾지 못했으면 그 사실도 저장해서 다시 묻지 않아요 (CLAUDE.md 1-1)."""
    sheet_key = c.get("sheet")
    if not sheet_key:
        return None
    key = face_card_key(sheet_key)
    if media.get(key) is not None:
        return key
    miss = _load_json(media, key + ".json")
    if miss and miss.get("found") is False:
        return None
    sheet = media.get(sheet_key)
    if sheet is None:
        return None
    try:
        r = llm.json(system, FACE_TASK.format(name=c.get("name") or c.get("id")), FACE_SCHEMA,
                     images=[thumbnail(sheet, 1568)], effort=effort, max_tokens=4000)
    except Exception:
        return None  # 얼굴 카드가 없어도 시트로 그릴 수 있어요
    costs.append(r.result.cost_entry())
    d = r.data
    crop = crop_region(sheet, d.get("x"), d.get("y"), d.get("w"), d.get("h"), pad=0.05, max_side=768) if d.get("found") else None
    if crop is None:
        _save_json(media, key + ".json", {"found": False})
        return None
    media.put(key, to_png(crop))
    return key


PROP_CHECK_SCHEMA = _obj({"matches": _BOOL, "note": _STR})

PROP_CHECK_TASK = """# 과제: 소품 카드 검사
첨부한 그림은 웹툰 소품 '{name}'의 기준 그림(소품 카드)이다. 이 카드는 모든 컷이 따라 그릴 기준이 된다.
명세: {description}
아래가 모두 맞을 때만 matches를 true로 하라: 그 소품이 한 번만 그려짐(같은 물건이 둘 이상 그려지지 않음, 사람·손·배경·다른 물건 없음),
명세의 모양·색·재질과 부품의 개수·붙은 위치가 같음, 글자·워터마크 없음. 화풍 때문에 질감이 단순한 것은 틀린 것이 아니다. 틀리면 note에 무엇이 다른지 한국어 한 문장으로 적어라."""


def prop_card_key(series_id: str, prop: dict[str, Any], style: str) -> str:
    """소품 카드는 생김새 명세와 화풍이 같으면 작품 안 모든 회차가 같이 써요."""
    h = hashlib.sha256(f"v2|{prop['description']}|{style}".encode()).hexdigest()[:10]
    slug = re.sub(r"[^a-z0-9_-]", "", str(prop.get("id", "")).lower())[:30] or "prop"
    return f"series/{series_id}/props/{slug}-{h}.png"


def make_prop_card(images: Any, llm: "JSONModel", system: str, media: Media, key: str, prop: dict[str, Any],
                   style: str, base: str, masters: list[bytes], model: str | None, effort: str,
                   costs: list[dict[str, Any]]) -> str | None:
    """소품 카드를 그리고 검사해요. 그림은 검사 전에 바로 저장하고(CLAUDE.md 1-1), 검사 결과도 저장해 다시 묻지 않아요.
    검사에 떨어지면 한 번만 다시 그리고, 그래도 틀리면 쓰지 않아요 (틀린 기준을 다음 단계로 넘기지 않아요, 1-5)."""
    verdict = _load_json(media, key + ".json") or {}
    if verdict.get("ok") is True and media.get(key) is not None:
        return key
    if verdict.get("ok") is False and verdict.get("tries", 0) >= 2:
        return None
    tries = int(verdict.get("tries", 0))
    while tries < 2:
        data = media.get(key) if tries == int(verdict.get("tries", 0)) and verdict.get("ok") is None else None
        if data is None:
            img = images.generate(
                f"{base} Prop design reference for a Korean webtoon: {prop['description']}. "
                "Exactly one of this object, shown once in a clear three-quarter view, whole object visible and centered, "
                "on a plain light gray background, evenly lit. No people, no hands, no other objects, no text, labels or watermark. "
                f"Style: {style}",
                seed=11 + tries,
                aspect_ratio="4:3",
                references=masters[:1] or None,
                model=model,
            )
            costs.append(img.cost_entry())
            data = trim_border(img.data)
            media.put(key, data)
        tries += 1
        try:
            r = llm.json(system, PROP_CHECK_TASK.format(name=prop.get("name") or prop.get("id"), description=prop["description"]),
                         PROP_CHECK_SCHEMA, images=[thumbnail(data, 1024)], effort=effort, max_tokens=2000)
        except Exception:
            _save_json(media, key + ".json", {"tries": tries})
            return None
        costs.append(r.result.cost_entry())
        ok = bool(r.data.get("matches"))
        _save_json(media, key + ".json", {"ok": ok, "tries": tries, "note": r.data.get("note", "")})
        if ok:
            return key
    return None


def _sheet_key(series_id: str, char: dict[str, Any], style: str) -> str:
    h = hashlib.sha256(f"v2|{char['appearance']}|{style}".encode()).hexdigest()[:10]
    slug = re.sub(r"[^a-z0-9_-]", "", char["id"].lower()) or "c"
    return f"series/{series_id}/refs/{slug}-{h}.png"


def _valid_model(m: Any) -> str | None:
    return m if isinstance(m, str) and m in IMAGE_MODELS else None


def _model_slug(m: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", m.lower()).strip("-")[-40:]


def images_default_model(images: Any) -> str | None:
    return getattr(images, "model", None)


# 합격을 막는 주요 결함: 인물이 시트와 다름(K-1), 장면 연속성(K-2), 소품이 소품 카드와 다름(K-3), 이야기와 다름(S-1), 사람 수(AI-07)
BLOCKING_CODES = ("K-1", "K-2", "K-3", "S-1", "AI-07")


def blocking_defects(defects: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """치명 결함 전부, 그리고 인물·스토리·연속성 주요 결함."""
    return [
        d for d in defects
        if d.get("severity") == "critical"
        or (d.get("severity") == "major" and str(d.get("code", "")).startswith(BLOCKING_CODES))
    ]


def _rank(c: dict[str, Any], pass_score: int) -> tuple[int, int]:
    no_critical = not any(d["severity"] == "critical" for d in c["defects"])
    ok = no_critical and (c["score"] >= pass_score or bool(c.get("story_ok")))
    return (1 if ok else 0, c["score"])


def own_art(brief: dict[str, Any], media: Media, n: int = 3) -> list[bytes]:
    """대표가 '내 그림'으로 올린 그림. 대표에게 권리가 있어 그림 모델에 참고 그림으로 직접 보내요 (남의 웹툰 캡처는 보내지 않아요)."""
    out = []
    for k in (brief.get("ownArt") or [])[:n]:
        try:
            b = media.get_private(k)
        except Exception:
            b = None
        if b:
            out.append(b)
    return out


def scene_text(plan: dict[str, Any], panel: dict[str, Any], voice: dict[str, Any] | None = None) -> str:
    """이 컷이 속한 장면의 연속성표 (영어). 같은 장면의 모든 컷이 같은 값을 받아 장소·빛·옷·위치가 이어져요.
    작품에서 작화 톤 프리셋을 켰으면 장면 분위기(mood)에 맞는 색·빛 지시를 끝에 더해요."""
    sc = next((x for x in plan.get("scenes") or [] if x.get("id") == panel.get("scene")), None)
    if not sc:
        return ""
    keys = (("place", "Place"), ("time_light", "Time and light"), ("layout", "Positions and screen direction"),
            ("outfits", "Outfits"), ("props_state", "Prop states"))
    out = " ".join(f"{label}: {sc[k]}." for k, label in keys if (sc.get(k) or "").strip())
    tone = tone_prompt(voice, sc.get("mood"))
    return f"{out} Color and light tone for this scene: {tone}".strip() if tone else out


def story_check(llm: JSONModel, system: str, plan: dict[str, Any], costs: list[dict[str, Any]]) -> dict[str, Any]:
    """그리기 전에 컷 목록이 대본을 빠짐없이, 순서대로, 앞뒤가 이어지게 담았는지 글로 검사하고 고쳐요."""
    panels = plan.get("panels") or []
    rows = "\n".join(
        json.dumps({k: p.get(k) for k in ("index", "scene", "continuity", "shot", "description", "character_ids", "dialogue")}, ensure_ascii=False)
        for p in panels
    )
    scenes = "\n".join(json.dumps(x, ensure_ascii=False) for x in plan.get("scenes") or []) or "(없음)"
    try:
        r = llm.json(system, STORY_CHECK_TASK.format(scenes=scenes, panels=rows), STORY_CHECK_SCHEMA, effort="medium", max_tokens=32000)
    except Exception as e:  # 검사가 실패해도 그리기는 할 수 있어요. 대신 검사하지 못했다고 남겨요.
        return {"fixed": [], "missing_beats": [], "error": str(e)[:200]}
    costs.append(r.result.cost_entry())
    by_index = {p["index"]: p for p in panels}
    fixed = []
    for f in r.data.get("panel_fixes") or []:
        p = by_index.get(f.get("index"))
        if not p:
            continue
        if (f.get("description") or "").strip():
            p["description"] = f["description"].strip()
        if (f.get("continuity") or "").strip():
            p["continuity"] = f["continuity"].strip()
        fixed.append({"index": p["index"], "problem": (f.get("problem") or "").strip()})
    missing = [m.strip() for m in r.data.get("missing_beats") or [] if (m or "").strip()]
    return {"fixed": fixed, "missing_beats": missing}


def scene_groups(panels: list[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    """같은 장면의 컷끼리 순서대로 묶어요. 장면 안에서는 차례로 그려 앞 컷을 다음 컷의 참고로 쓰고, 장면끼리는 동시에 그려요."""
    groups: dict[Any, list[dict[str, Any]]] = {}
    order: list[Any] = []
    for p in panels:
        key = p.get("scene") if isinstance(p.get("scene"), int) else ("solo", p["index"])
        if key not in groups:
            groups[key] = []
            order.append(key)
        groups[key].append(p)
    return [groups[k] for k in order]


MAX_STRIP = 3  # 이어지는 컷 한 묶음의 최대 컷 수


def strip_links(panels: list[dict[str, Any]]) -> dict[int, int]:
    """이어지는 긴 세로 컷: {컷 번호: 위에 이어 붙는 앞 컷 번호}. 같은 장면의 바로 다음 컷끼리만, 한 묶음에 MAX_STRIP컷까지."""
    links: dict[int, int] = {}
    run = 1
    for a, b in zip(panels, panels[1:]):
        ok = (
            bool(a.get("joins_next"))
            and isinstance(a.get("scene"), int)
            and a.get("scene") == b.get("scene")
            and b["index"] == a["index"] + 1
            and run < MAX_STRIP
        )
        if ok:
            links[b["index"]] = a["index"]
            run += 1
        else:
            run = 1
    return links


def strips(panels: list[dict[str, Any]]) -> list[list[int]]:
    """이어지는 컷 묶음 목록 (컷 번호)."""
    links = strip_links(panels)
    out: list[list[int]] = []
    for p in panels:
        i = p["index"]
        if i in links and out and out[-1][-1] == links[i]:
            out[-1].append(i)
        elif any(v == i for v in links.values()):
            out.append([i])
    return [g for g in out if len(g) > 1]


def judge_text(examples: list[dict[str, Any]], n: int = 12) -> str:
    """대표가 판정한 컷을 검사 지시의 사례로 바꿔요. 특히 검사기는 합격시켰는데 대표가 'AI 같다'고 한 컷이 중요해요."""
    rows = []
    missed = [e for e in examples if e.get("owner_verdict") == "ai" and e.get("passed")]
    rest = [e for e in examples if e not in missed and e.get("owner_verdict") in ("ai", "good")]
    for e in (missed + rest)[:n]:
        verdict = "AI 같다(불합격이어야 함)" if e["owner_verdict"] == "ai" else "좋다(합격)"
        note = (e.get("owner_note") or "").strip()
        rows.append(
            f"- 대표 판정: {verdict} · 검사기 점수 {e.get('score', '-')}점"
            + (" (검사기는 합격시킴)" if e["owner_verdict"] == "ai" and e.get("passed") else "")
            + f" · 컷: {(e.get('description') or '')[:160]}"
            + (f" · 대표 메모: {note[:200]}" if note else "")
        )
    if not rows:
        return ""
    return (
        "\n## 대표 판정 사례 (검사 기준을 대표 눈에 맞춘다)\n"
        "대표가 직접 본 컷과 그 판정이다. 대표가 'AI 같다'고 한 이유(메모)와 같은 문제가 이 그림에 보이면 AI 계열 결함(주요 이상)으로 적고, "
        "검사기가 합격시켰지만 대표가 떨어뜨린 사례와 비슷하면 점수를 더 엄하게 매긴다.\n" + "\n".join(rows) + "\n"
    )


def llm_named(llm: JSONModel, name: str | None) -> JSONModel:
    """같은 설정으로 다른 글 모델을 써요 (예: 컷 목록·검사만 Fable 5.2로 시험). 이름이 없거나 같거나 모르는 모델이면 그대로."""
    from .llm import PRICES, TextModel

    if not name or name == getattr(llm, "model", None) or name not in PRICES or not isinstance(llm, TextModel):
        return llm
    return TextModel(name, llm.effort, llm.client)


def identity_defects(defects: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """인물이 시트와 다르다는 결함(K-1 주요 이상)."""
    return [d for d in defects if str(d.get("code", "")).startswith("K-1") and d.get("severity") in ("major", "critical")]


def only_identity_wrong(c: dict[str, Any], pass_score: int, story_first: bool = False) -> bool:
    """떨어진 이유가 인물 생김새뿐인지. 그렇다면 새로 그리지 않고 그 그림에서 인물만 고쳐요 (구도·배경은 이미 맞아요)."""
    ids = identity_defects(c.get("defects") or [])
    if not ids:
        return False
    others = [d for d in c.get("defects") or [] if d not in ids]
    # 다른 주요·치명 결함(구도, 손, 연속성)이 남아 있으면 인물만 고쳐도 합격하지 못해요. 비교 시험에서 이런 컷을
    # 고쳐 그렸다가 두 번 모두 돈만 쓰고 떨어졌어요. 그럴 때는 새로 그리는 쪽에 맡겨요.
    if story_first:  # 인물·스토리 기준: 다른 막는 결함만 없으면 인물을 고쳤을 때 합격해요
        return not blocking_defects(others)
    if any(d.get("severity") in ("major", "critical") for d in others):
        return False
    # 인물 결함을 빼면 합격선 근처인지: 인물 결함 하나에 15점씩 깎인 것으로 봐요
    return c.get("score", 0) + 15 * len(ids) >= pass_score or c.get("identity_capped", False)


def run_art(ctx: dict[str, Any], llm: JSONModel, images: ImageGen, media: Media, s: ArtSettings) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    costs = Costs()
    system = render_guidelines(ctx["guidelines"])
    payload = ctx.get("payload") or {}
    # 글 모델 시험: 작업마다 컷 목록·검사 모델을 바꿔 볼 수 있어요 (비용은 장부에 모델 이름으로 따로 남아요)
    plan_llm = llm_named(llm, payload.get("plan_model") or s.plan_model)
    check_llm = llm_named(llm, payload.get("check_model") or s.check_model)
    instruction = ctx.get("instruction") or ""
    prev = ctx.get("previous_body") or {}
    redraw = [int(i) for i in payload.get("panels") or []]
    # ④+ 인물 시트가 승인돼 있으면 외모 명세와 시트를 그대로 써요 (작화가 외모를 새로 쓰지 않아요)
    sheets_body = (ctx.get("input_bodies") or {}).get("sheets") or {}
    from .research import research_text  # research가 visual을 불러 써서 여기서 불러요

    research = research_text((ctx.get("input_bodies") or {}).get("research"))
    fixed = [
        {k: c.get(k) for k in ("id", "name", "kind", "appearance", "never", "sheet")}
        for c in (sheets_body.get("characters") or [])
        if sheets_body.get("kind") == "sheets" and c.get("sheet")
    ]

    # 작업이 도중에 끊겨 다시 시작하면(작업기 종료, 일시 오류) 같은 결과물의 컷 목록과 끝난 컷을 이어 써요.
    _ep = ctx["episode"]["number"] if ctx.get("episode") else 0
    ck_base = f"series/{ctx['series']['id']}/ep{_ep:03d}/art/{ctx['artifact_id']}/_progress"
    saved_plan = _load_json(media, f"{ck_base}/plan.json")

    if saved_plan:
        plan = saved_plan
        redraw = [int(i) for i in plan.pop("_redraw", [])]
    elif redraw and prev.get("kind") == "art":
        # 고른 컷만 다시 그려요. 컷 목록과 인물 명세는 이전 결과를 그대로 써요.
        plan = {"style_prompt": prev["style_prompt"], "characters": prev["characters"], "scenes": prev.get("scenes") or [],
                "story_check": prev.get("story_check") or {}, "panels": [dict(p) for p in prev["panels"]]}
    else:
        redraw = []
        _report(ctx, "콘티를 컷 목록으로 정리 중")
        task = PLAN_TASK.format(max_panels=s.max_panels) + "\n" + _inputs_text(ctx)
        if fixed:
            task += (
                "\n\n## 고정 등장인물 (④+ 인물 시트에서 승인됨)\n"
                "characters에는 아래 목록을 id, name, appearance까지 그대로 옮기고, character_ids에는 이 id만 쓴다. 외모를 새로 쓰거나 바꾸지 마라.\n"
                + "\n".join(f"- {c['id']}: {c['name']} ({c.get('kind', 'person')})" for c in fixed)
            )
        if instruction:
            task += f"\n\n## 대표의 추가 지시 (가장 우선)\n{instruction}"
        # 컷이 70~80개면 컷 목록 JSON만 3만 토큰을 넘어요. 생각 토큰도 같은 한도를 쓰니 넉넉히 줘요.
        r = plan_llm.json(system, task, PLAN_SCHEMA, effort="medium", max_tokens=96000)
        costs.add(r.result.cost_entry())
        plan = r.data
        if fixed:
            plan["characters"] = [dict(c) for c in fixed]
        plan["panels"] = plan["panels"][: s.max_panels]
        for i, p in enumerate(plan["panels"]):
            p["index"] = i + 1
    story_pending = bool(saved_plan.get("_story_pending")) if saved_plan else "story_check" not in plan
    plan.pop("_story_pending", None)
    if not saved_plan:
        _save_json(media, f"{ck_base}/plan.json", {**plan, "_redraw": redraw, "_story_pending": story_pending})
    if story_pending and plan.get("panels"):
        # 그리기 전에 글로 이야기 연결을 검사하고 고쳐요 (CLAUDE.md 1-5: 돈 쓰기 전에 막을 수 있는 건 막는다).
        # 컷 목록을 먼저 저장해 두고, 검사 결과도 바로 저장해요. 다시 시작하면 둘 다 다시 만들지 않아요.
        _report(ctx, "그리기 전 이야기 연결 검사 중")
        plan["story_check"] = story_check(plan_llm, system, plan, costs)
        _save_json(media, f"{ck_base}/plan.json", {**plan, "_redraw": redraw, "_story_pending": False})

    if not plan["panels"]:
        raise StageInputError("콘티에서 컷을 찾지 못했어요. 콘티 결과를 확인해 주세요.")

    # 그림 모델: 이번 작업에서 고른 것 > 작품에 정해 둔 것 > 기본값
    brief = (ctx.get("series") or {}).get("brief") or {}
    voice = voice_of(ctx.get("series"))
    model = _valid_model(payload.get("model")) or _valid_model(payload.get("adopt_model")) or _valid_model(brief.get("imageModel"))
    compare = [m for m in (payload.get("compare_models") or []) if _valid_model(m)]

    # 비교 시험에서 고른 모델의 그림을 그 컷의 결과로 삼아요
    adopt = _valid_model(payload.get("adopt_model"))
    if adopt:
        for p in plan["panels"]:
            v = next((v for v in p.get("variants") or [] if v["model"] == adopt), None)
            if v:
                p.update({"image": v["image"], "score": v["score"], "defects": v["defects"], "passed": v["passed"]})
            p.pop("variants", None)

    # 처음 작화는 시험 컷만 그려요. 대표가 보고 '나머지 그리기'를 누르면 나머지를 그려요.
    links = strip_links(plan["panels"]) if s.join_strips else {}
    if not redraw and s.test_panels > 0 and not payload.get("full"):
        redraw = choose_test_panels(plan["panels"], s.test_panels)
        # 이어지는 컷 묶음의 아래 컷이 뽑히면 묶음 첫 컷으로 바꿔요 (앞 컷 없이 아래만 먼저 그리면 나중에 이어지지 않아요)
        def head(i: int) -> int:
            while i in links:
                i = links[i]
            return i
        redraw = sorted({head(i) for i in redraw})
        test_run = True
    else:
        test_run = False
    # 묶음의 위 컷을 다시 그리면 그 아래 이어진 컷도 함께 다시 그려요. 아니면 이음새가 어긋나요.
    join_added: list[int] = []
    if redraw and not test_run and not compare and links:
        nxt = {v: k for k, v in links.items()}
        for i in sorted(redraw):
            j = nxt.get(i)
            while j is not None:
                if j not in redraw and j not in join_added:
                    join_added.append(j)
                j = nxt.get(j)
        redraw = sorted(set(redraw) | set(join_added))

    # ④에서 대표가 고른 화풍: 영어 화풍 문구와 화풍 마스터 그림
    style_body = (ctx.get("input_bodies") or {}).get("style") or {}
    chosen = style_body.get("chosen")
    base = WEBTOON_BASE
    chosen_medium = "cel"
    if isinstance(chosen, int) and 0 <= chosen < len(style_body.get("candidates") or []):
        plan["style_prompt"] = style_body["candidates"][chosen]["style_prompt"]
        chosen_medium = style_body["candidates"][chosen].get("medium") or "cel"
        base = base_for(chosen_medium)
    # ④+에서 금지 소품·장식을 지운 깨끗한 마스터를 만들었으면 그것을 써요
    master_keys = (sheets_body.get("clean_masters") or []) if sheets_body.get("kind") == "sheets" else []
    masters = [m for m in (media.get(k) for k in (master_keys or style_body.get("style_masters") or [])[:2]) if m]
    # 대표가 직접 그린 그림(권리가 대표에게 있는 그림)은 그림 모델이 직접 보고 따라 그려요. 화풍 기준으로 가장 앞에 둬요.
    own = own_art(brief, media)
    if own:
        masters = own[:1] + masters[:1]

    style = plan["style_prompt"]
    chars = {c["id"]: dict(c) for c in plan["characters"]}
    # ④+에서 대표가 잠근 부품 그림: 그 인물이 나오는 컷에 참고 그림으로 넣어요.
    # 소품(칼·도구)은 늘 넣어요. 옷차림·머리 모양은 시트가 그 부품과 다르게 그려졌을 때만 넣어요
    # (틀린 시트를 따라 그리지 않게, 부품 그림이 시트보다 우선이라고 지시해요).
    mismatched = {
        pc["id"]
        for c in (sheets_body.get("characters") or [])
        for pc in (c.get("part_checks") or [])
        if not pc.get("matches", True)
    }
    locked_objects: list[dict[str, Any]] = []
    if sheets_body.get("kind") == "sheets" and sheets_body.get("phase") != "parts":
        for p in sheets_body.get("parts") or []:
            kind = p.get("kind") or "object"
            if p.get("locked") and (kind == "object" or p["id"] in mismatched):
                b = media.get(p["locked"])
                if b is not None:
                    locked_objects.append({**p, "kind": kind, "data": b, "overrides": p["id"] in mismatched})
        locked_objects.sort(key=lambda p: not p["overrides"])  # 시트가 틀린 부품을 먼저 넣어요

    _report(ctx, "인물 시트 준비 중")
    # 인물 시트: 외모 명세와 화풍이 같으면 한 번만 그려서 모든 회차가 같이 써요 (04번 일관성 1층).
    for c in chars.values():
        if c.get("sheet") and str(c["sheet"]).startswith(f"series/{ctx['series']['id']}/sheets/") and media.get(c["sheet"]) is not None:
            continue  # ④+에서 승인한 시트
        key = _sheet_key(ctx["series"]["id"], c, style + "|" + ",".join(style_body.get("style_masters") or []))
        if media.get(key) is None:
            img = images.generate(
                f"{base} Character turnaround sheet for a Korean webtoon. {c['name']}: {c['appearance']}. "
                "Front view, side view and back view side by side, full body, plus three head close-ups (neutral, angry, smiling). "
                f"Pure flat white background with no texture. Style: {style}. No text, labels or watermark.",
                seed=1,
                aspect_ratio="4:3",
                references=masters or None,
                model=model,
            )
            costs.add(img.cost_entry())
            media.put(key, trim_border(img.data))
        c["sheet"] = key

    # 얼굴 카드: 시트의 정면 얼굴을 크게 잘라 둬요. 시트 한 장(4:3)에 전신 3개와 얼굴 3개가 들어가 얼굴이 작아서,
    # 그림 모델도 검사도 얼굴을 놓쳤어요. 인물마다 한 번만 만들고 모든 회차가 같이 써요.
    if s.face_refs:
        _report(ctx, "얼굴 카드 준비 중")
        for c in chars.values():
            if kind_of(c) == "person" and c.get("sheet"):
                fk = make_face_card(check_llm, system, media, c, s.check_effort, costs)
                if fk:
                    c["face"] = fk

    # 소품 카드: 컷 목록이 뽑은 이 화의 기본 소품. 같은 명세면 작품 전체가 같이 써요.
    prop_cards: dict[str, dict[str, Any]] = {}
    plan_props = [p for p in (plan.get("props") or []) if (p.get("description") or "").strip() and p.get("id")][:8]
    used_props = {pid for p in plan["panels"] for pid in p.get("prop_ids") or []}
    plan_props = [p for p in plan_props if p["id"] in used_props]
    if s.prop_cards and plan_props:
        def one_prop(p: dict[str, Any]) -> tuple[dict[str, Any], str | None, list[dict[str, Any]]]:
            local: list[dict[str, Any]] = []
            key = prop_card_key(ctx["series"]["id"], p, style)
            try:
                return p, make_prop_card(images, check_llm, system, media, key, p, style, base, masters, model, s.check_effort, local), local
            finally:
                for e in local:
                    costs.add(e)

        for p, key, _ in _map_progress(ctx, s.parallel, one_prop, plan_props, "소품 카드 준비 중"):
            b = media.get(key) if key else None
            if b is not None:
                owner = chars.get(p.get("owner") or "")
                prop_cards[p["id"]] = {"id": p["id"], "name": p.get("name") or p["id"], "owner_name": owner["name"] if owner else "",
                                       "kind": "object", "data": b, "key": key, "overrides": False}

    artifact_id = ctx["artifact_id"]
    ep = ctx["episode"]["number"] if ctx.get("episode") else 0
    key_base = f"series/{ctx['series']['id']}/ep{ep:03d}/art/{artifact_id}"

    names = {c["id"]: c["name"] for c in chars.values()}
    judge_block = judge_text(ctx.get("judge_examples") or [])

    def check(
        panel: dict[str, Any], cast: list[dict[str, Any]], data: bytes, local: list[dict[str, Any]],
        sheet_cast: list[dict[str, Any]] | None = None, sheets: list[bytes] | None = None, anchor: bytes | None = None,
        join: dict[str, Any] | None = None, face_cast: list[dict[str, Any]] | None = None, faces: list[bytes] | None = None,
    ) -> dict[str, Any]:
        sheet_cast = sheet_cast or []
        face_cast, faces = face_cast or [], faces or []
        scene = scene_text(plan, panel)
        scene_block = ""
        if scene or panel.get("continuity"):
            scene_block = (
                "\n## 장면 연속성표 (같은 장면의 모든 컷이 따라야 한다)\n" + (scene or "(없음)")
                + "\n## 바로 앞 컷에서 이어지는 것\n" + (panel.get("continuity") or "(없음)") + "\n"
            )
        if join:
            scene_block += (
                f"\n## 이어지는 긴 세로 컷\n이 그림의 위쪽 {round(join['overlap'] * 100)}%는 바로 앞 컷의 아래 끝을 그대로 이어받은 부분이고, 독자 화면에서 앞 컷과 겹쳐 한 장으로 보인다. "
                "그 부분은 결함이 아니다. 그 아래가 같은 공간으로 끊김 없이 이어지지 않거나, 경계에 선·띠·색 차이가 보이면 code J-1, 주요(major)로 적어라.\n"
            )
        face_first = len(sheet_cast) + 2
        props_here = [prop_cards[pid] for pid in panel.get("prop_ids") or [] if pid in prop_cards][:MAX_PART_REFS]
        prop_first = face_first + len(faces)
        prop_note = (
            "얼굴 카드 다음 그림은 이 컷에 나오는 소품의 기준 그림(소품 카드)이다: "
            + ", ".join(f"{prop_first + i}번째 그림 = {p['name']}" for i, p in enumerate(props_here))
            + ". 컷에 보이는 그 소품의 모양, 개수, 색, 크기 비율, 붙은 위치가 카드와 다르면 code K-3, 주요(major)로 무엇이 다른지 적어라. "
            "각도·빛·가려짐 때문에 달라 보이는 것은 결함이 아니다."
        ) if props_here else ""
        r = check_llm.json(
            system,
            CHECK_TASK.format(
                panel=json.dumps({k2: camera_text(panel.get(k2, "")) if k2 == "camera" else panel.get(k2, "")
                                  for k2 in ("shot", "camera", "depth", "description", "character_ids", "avoid")}, ensure_ascii=False),
                scene=scene_block + judge_block,
                cast=json.dumps([{"id": c["id"], "kind": kind_of(c), "appearance": c["appearance"], "never": c.get("never") or []} for c in cast], ensure_ascii=False) or "(없음)",
                sheet_order=", ".join(f"{i + 2}번째 그림 = {c['name']}" for i, c in enumerate(sheet_cast)) or "(시트 없음)",
                style=style,
                medium_rule=medium_rule(chosen_medium),
                face_note=(
                    "시트 다음 그림은 인물의 얼굴 카드(시트의 정면 얼굴을 크게 자른 것)다: "
                    + ", ".join(f"{face_first + i}번째 그림 = {c['name']}의 얼굴" for i, c in enumerate(face_cast))
                    + ". 얼굴은 이 카드와 비교한다."
                ) if faces else "",
                prop_note=prop_note,
                master_note="그다음 그림은 작품의 화풍 기준 그림이다. 선 굵기, 채색, 명암, 질감이 이와 다르면 V-7 주요(major)로 적어라." if masters else "",
                anchor_note=(
                    "맨 마지막 그림은 같은 장면의 바로 앞 컷(합격한 그림)이다. 장소 배치, 빛과 시간, 인물의 옷·머리·소품, 소품 상태, 인물의 화면 좌우가 "
                    "앞 컷이나 장면 연속성표와 다르면 code K-2, 주요(major)로 무엇이 다른지 적어라. 지시한 카메라·동작의 변화는 결함이 아니다."
                )
                if anchor
                else "",
                research=f"\n## ③+ 고증 자료 (옷·머리·무기·건물은 이것과 맞아야 한다)\n{research}\n" if research else "",
            ),
            CHECK_SCHEMA,
            images=[thumbnail(data, 1568)]
            + [thumbnail(b, 640) for b in (sheets or [])]
            + [thumbnail(b, 512) for b in faces]
            + [thumbnail(p["data"], 512) for p in props_here]
            + ([thumbnail(masters[0], 512)] if masters else [])
            + ([thumbnail(anchor, 768)] if anchor else []),
            effort=s.check_effort,
            max_tokens=8000,
        )
        local.append(r.result.cost_entry())
        d = r.data
        defects = list(d.get("defects") or [])
        humans = [c for c in cast if kind_of(c) == "person"]
        if humans and d.get("people_count", len(humans)) < len(humans):
            defects.append({"code": "AI-07", "severity": "major", "note": f"사람 수 {d['people_count']}명 (지시: {len(humans)}명)"})
        # 기계 검사 (돈이 들지 않아요): 한 장에 컷이 여러 개 들어간 만화책 페이지 모양
        for note in comic_page_bands(data):
            defects.append({"code": "P-1", "severity": "critical", "note": note})
        if join:  # 이음새 기계 검사 (돈이 들지 않아요)
            for note in seam_check(data, join["canvas"], join["overlap"]):
                defects.append({"code": "J-1", "severity": "critical" if "비어" in note else "major", "note": note})
        res = {"score": max(0, min(100, int(d["score"]))), "defects": defects}
        # 확대 검사: 줄인 그림으로는 작은 가짜 글자, 시트와 다른 얼굴, 손가락을 놓쳐요 (1화 시험: 가짜 부적 글자가 88점 합격).
        # 이미 떨어진 그림은 다시 그릴 테니 확대 검사를 하지 않아요 (돈 아끼기).
        if s.zoom_check and (_rank(res, s.pass_score)[0] or (s.story_first and res["score"] >= s.story_min_score and not blocking_defects(res["defects"]))):
            crops: list[bytes] = []
            order: list[str] = []
            for rg in (d.get("regions") or [])[:6]:
                kind = rg.get("kind")
                c = crop_region(data, rg.get("x"), rg.get("y"), rg.get("w"), rg.get("h"))
                if c is None or kind not in ("face", "text", "hand"):
                    continue
                crops.append(c)
                label = {"face": "얼굴", "text": "글자 같은 곳", "hand": "손"}[kind]
                who = names.get(rg.get("character_id") or "")
                order.append(f"{len(crops)}번째 = {label}" + (f" ({who})" if kind == "face" and who else ""))
            if crops:
                z = check_llm.json(
                    system,
                    ZOOM_TASK.format(
                        order=", ".join(order),
                        sheet_order=", ".join(
                            [f"{len(crops) + i + 1}번째 = {c['name']} 시트" for i, c in enumerate(sheet_cast)]
                            + [f"{len(crops) + len(sheet_cast) + i + 1}번째 = {c['name']} 얼굴 카드" for i, c in enumerate(face_cast)]
                        ) or "(시트 없음)",
                    ),
                    ZOOM_SCHEMA,
                    images=crops + [thumbnail(b, 768) for b in (sheets or [])] + [thumbnail(b, 512) for b in faces],
                    effort=s.check_effort,
                    max_tokens=4000,
                )
                local.append(z.result.cost_entry())
                extra = [dict(x, note="(확대 검사) " + x["note"]) for x in z.data.get("zoom_defects") or [] if (x.get("note") or "").strip()]
                if extra:
                    penalty = sum(15 if x["severity"] == "major" else 3 if x["severity"] == "minor" else 0 for x in extra)
                    res = {"score": max(0, res["score"] - penalty), "defects": defects + extra}
        # 인물 일관성 관문: 시트와 다른 인물(K-1 주요 이상)은 점수가 높아도 합격시키지 않아요.
        # 예전에는 K-1을 적고도 점수를 80 넘게 줘서, 얼굴이 바뀐 컷이 그대로 연재 후보가 됐어요.
        if s.identity_gate and identity_defects(res["defects"]) and res["score"] >= s.pass_score:
            res = {**res, "score": s.pass_score - 1, "identity_capped": True}
        # 인물·스토리 기준 합격: 점수가 낮아도 막는 결함이 없으면 합격이에요 (검사기 점수가 결함 없는 컷에도 72~78점을 줘서
        # 쓸 수 있는 컷이 다시 그리기로 돈을 썼어요). 인물 관문을 끈 경우에도 K-1은 그대로 막아요.
        if s.story_first and res["score"] >= s.story_min_score and not blocking_defects(res["defects"]):
            res = {**res, "story_ok": True}
        return res

    def draw(panel: dict[str, Any], anchor: bytes | None = None, join_src: bytes | None = None) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        local: list[dict[str, Any]] = []
        # 지난 그림의 후처리 표시는 새 그림에 넘기지 않아요
        panel = {k: v for k, v in panel.items() if k not in ("join", "join_failed", "raw_image", "color_matched")}
        aspect = ASPECT.get(panel.get("height") or "normal", "3:4")
        # 이어지는 컷: 앞 컷 아래 끝을 위에 붙인 그림판을 넘겨 그 아래로 이어 그려요. 앞 컷 참고 자리를 이 그림판이 대신해요.
        canvas = continue_canvas(join_src, aspect) if (join_src is not None and not compare) else None
        if canvas:
            anchor = None
        cast = [chars[cid] for cid in panel["character_ids"] if cid in chars]
        # 인물 시트는 컷에 나오는 인물(동물 포함) 모두, 많아야 MAX_SHEETS장. 시트가 없는 인물만 빠져요.
        sheet_cast: list[dict[str, Any]] = []
        sheets: list[bytes] = []
        for c in cast:
            b = media.get(c["sheet"]) if c.get("sheet") else None
            if b is not None and len(sheets) < MAX_SHEETS:
                sheet_cast.append(c)
                sheets.append(b)
        # 얼굴 카드: 컷에 나오는 사람 인물마다 (시트가 들어간 인물만), 많아야 MAX_FACE_REFS장
        face_cast: list[dict[str, Any]] = []
        faces: list[bytes] = []
        for c in sheet_cast:
            fb = media.get(c["face"]) if c.get("face") and kind_of(c) == "person" else None
            if fb is not None and len(faces) < MAX_FACE_REFS:
                face_cast.append(c)
                faces.append(fb)
        # 화풍 마스터는 남는 자리에 (최소 1장, 많아야 2장). 같은 장면의 앞 컷이 있으면 그 자리 하나를 내줘요.
        # 마스터 그림 속 인물의 얼굴이 섞여 들어가지 않게, 사람이 나오는 컷은 마스터를 한 장만 넣어요.
        use_masters = masters[: max(1, min(1 if face_cast else 2, MAX_REFS - len(sheets) - (1 if anchor else 0)))]
        ids = {c["id"] for c in cast}
        part_refs = [
            {"name": p["name"], "owner_name": ", ".join(chars[o]["name"] for o in p.get("owners") or [] if o in chars), "data": p["data"],
             "kind": p.get("kind", "object"), "overrides": p.get("overrides", False)}
            for p in locked_objects
            if ids & set(p.get("owners") or [])
        ]
        # 컷 목록의 기본 소품 카드 (잠근 부품과 같은 이름이면 잠근 부품을 써요)
        part_refs += [p for pid in panel.get("prop_ids") or [] if (p := prop_cards.get(pid)) and p["name"] not in {q["name"] for q in part_refs}]
        part_refs = part_refs[:MAX_PART_REFS]
        if canvas:
            use_masters = use_masters[: max(1, MAX_REFS - len(sheets) - 1)]
        # 자리가 모자라면 소품 그림부터 줄여요 (인물 시트·얼굴·앞 컷이 일관성에 더 중요해요)
        room = MAX_ALL_REFS - len(use_masters) - len(sheets) - len(faces) - (1 if anchor else 0) - (1 if canvas else 0)
        part_refs = part_refs[: max(0, room)]
        refs = use_masters + sheets + faces + [p["data"] for p in part_refs] + ([anchor] if anchor else []) + ([canvas[0]] if canvas else [])
        prompt = _panel_prompt(
            style, panel, cast, sheet_cast, instruction if redraw and not test_run else "", len(use_masters), base, part_refs,
            scene=scene_text(plan, panel, voice), anchor_ref=len(refs) if anchor else 0, join_ref=len(refs) if canvas else 0,
            face_cast=face_cast,
        )
        join = {"canvas": canvas[0], "overlap": canvas[1]} if canvas else None
        # 이어 그린 그림은 테두리 자르기를 하지 않아요 (위쪽 이어받은 띠의 크기가 바뀌면 이음새가 어긋나요)
        tidy = (lambda b: b) if canvas else trim_border
        seed0 = panel["index"] * 100 + 10 * (ctx.get("attempt") or 1)

        if compare:
            # 모델 비교: 같은 지시로 모델마다 한 장씩 그려 나란히 보여줘요
            variants = []
            for m in compare:
                try:
                    img = images.generate(prompt, seed=seed0, references=refs or None, aspect_ratio=aspect, model=m)
                except Exception as e:  # 한 모델이 실패해도 나머지 비교는 계속해요
                    variants.append({"model": m, "error": str(e)[:300]})
                    continue
                local.append(img.cost_entry())
                key = media.put(f"{key_base}/{panel['index']:03d}-{_model_slug(m)}.png", trim_border(img.data))
                c = check(panel, cast, trim_border(img.data), local, sheet_cast, sheets, anchor, None, face_cast, faces)
                variants.append({"model": m, "image": key, **c, "passed": bool(_rank(c, s.pass_score)[0])})
            ok = [v for v in variants if "image" in v]
            best = ok[0] if ok else {"image": None, "score": 0, "defects": [], "passed": False}
            out = {**panel, "prompt": prompt, "aspect": aspect, "image": best["image"], "score": best["score"],
                   "defects": best["defects"], "passed": best["passed"], "variants": variants, "drawn_in": artifact_id}
            return out, local

        cands: list[dict[str, Any]] = []
        blocked = ""
        # 같은 결과물을 다시 돌리는 경우(작업기 종료, 이어서 그리기): 지난 시도에서 그려 둔 그림이 있으면
        # 새로 그리지 않고 검사만 다시 해요. 이 컷의 지시와 맞으면 그대로 써요 (그리기보다 훨씬 싸요).
        n_old = 0
        stalled = False
        for k in range(1, 4):
            old_key = f"{key_base}/{panel['index']:03d}-{k}.png"
            old = media.get(old_key)
            if old is None:
                break
            n_old = k
            cands.append({"image": old_key, "reused": True, **check(panel, cast, old, local, sheet_cast, sheets, anchor, join, face_cast, faces)})
            if _rank(cands[-1], s.pass_score)[0]:
                break
        fix_key = f"{key_base}/{panel['index']:03d}-fix.png"
        if n_old and not any(_rank(c, s.pass_score)[0] for c in cands) and (old_fix := media.get(fix_key)) is not None:
            # 지난 시도에서 인물만 고쳐 그린 그림이 있으면 새로 그리기 전에 그것부터 검사해요 (이미 돈을 쓴 그림이에요)
            cands.append({"image": fix_key, "reused": True, "repaired_from": cands[-1]["image"],
                          **check(panel, cast, old_fix, local, sheet_cast, sheets, anchor, join, face_cast, faces)})
        for k in range(s.candidates):
            if cands and _rank(max(cands, key=lambda c: _rank(c, s.pass_score)), s.pass_score)[0]:
                break  # 다시 쓴 그림이 합격이면 새로 그리지 않아요
            try:
                img = images.generate(prompt, seed=seed0 + k, references=refs or None, aspect_ratio=aspect, model=model)
            except NoImageError as e:
                # 이 컷만 그림 모델이 거부했어요 (안전 필터 등). 작업 전체를 멈추지 않고 이 컷만 비워 둬요.
                blocked = str(e)
                break
            local.append(img.cost_entry())
            data = tidy(img.data)
            key = media.put(f"{key_base}/{panel['index']:03d}-{k + 1 + n_old}.png", data)
            cands.append({"image": key, **check(panel, cast, data, local, sheet_cast, sheets, anchor, join, face_cast, faces)})
            if _rank(cands[-1], s.pass_score)[0]:
                break  # 합격 후보가 나오면 더 그리지 않아요
            if len(cands) >= 2 and _same_critical(cands[-1], cands[-2]):
                stalled = True
                break  # 같은 치명 결함이 연달아 나오면 다시 그려도 소용없어요 (시트·지시를 고쳐야 해요)
        if not cands:
            out = {**panel, "prompt": prompt, "aspect": aspect, "model": model or images_default_model(images), "image": None,
                   "score": 0, "defects": [], "passed": False, "candidates": [], "drawn_in": artifact_id,
                   "blocked": blocked or "그림이 만들어지지 않았어요."}
            out.pop("variants", None)
            return out, local
        best = max(cands, key=lambda c: _rank(c, s.pass_score))
        repair: dict[str, Any] = {}
        if (s.identity_repair and not canvas and sheets and not _rank(best, s.pass_score)[0]
                and only_identity_wrong(best, s.pass_score, s.story_first)):
            # 인물 고쳐 그리기: 구도·배경·빛은 맞고 인물 생김새만 틀린 그림이에요. 새로 그리면 구도까지 다시 운에 맡기니,
            # 이 그림을 바탕으로 인물만 시트·얼굴 카드대로 고쳐요 (그림 한 장 + 검사 한 번, 컷마다 많아야 한 번).
            fixed = None if any(c["image"] == fix_key for c in cands) else media.get(fix_key)  # 다시 시작한 작업이면 고친 그림을 다시 써요
            src = media.get(best["image"])
            if fixed is None and src is not None:
                wrong = "; ".join(d.get("note", "") for d in identity_defects(best["defects"]))[:600]
                fix_prompt = (
                    "Reference image 1 is a finished webtoon panel. Return the same panel with exactly the same composition, camera, "
                    "poses, background, lighting, colors, line style and framing. Correct only the characters' faces, hair, outfits "
                    "and props so each character matches their design sheet"
                    + (" and face close-up" if faces else "") + ". "
                    + " ".join(f"Reference image {i + 2} is the design sheet for {c['name']}." for i, c in enumerate(sheet_cast))
                    + " ".join(f" Reference image {i + 2 + len(sheets)} is the face close-up of {c['name']}." for i, c in enumerate(face_cast))
                    + f" What is wrong now: {wrong}"
                    + " No text, letters, speech bubbles, borders or watermark."
                )
                try:
                    img = images.generate(fix_prompt, seed=seed0 + 50, references=[src] + sheets + faces, aspect_ratio=aspect, model=model)
                except NoImageError:
                    img = None
                if img is not None:
                    local.append(img.cost_entry())
                    fixed = trim_border(img.data)
                    media.put(fix_key, fixed)  # 돈을 쓴 그림은 바로 저장해요 (CLAUDE.md 1-1)
            if fixed is not None:
                fc = {"image": fix_key, "repaired_from": best["image"],
                      **check(panel, cast, fixed, local, sheet_cast, sheets, anchor, join, face_cast, faces)}
                repair = {"identity_repair": {"from": best["image"], "score": fc["score"], "passed": bool(_rank(fc, s.pass_score)[0])}}
                cands.append(fc)
                best = max(cands, key=lambda c: _rank(c, s.pass_score))
        if not repair and best.get("repaired_from"):
            repair = {"identity_repair": {"from": best["repaired_from"], "score": best["score"], "passed": bool(_rank(best, s.pass_score)[0])}}
        passed = bool(_rank(best, s.pass_score)[0])
        image_key = best["image"]
        extra: dict[str, Any] = {}
        # 후처리: 같은 장면 앞 컷과 색 분위기가 조금 어긋나면 살짝 맞춰요 (04번 5.2). 큰 차이는 연출일 수 있어 두고,
        # 원본은 raw_image로 남겨요. 떨어진 그림은 손대지 않아요.
        if canvas and passed:
            # 뷰어가 이 컷 위쪽(이어받은 띠)을 앞 컷 아래에 겹쳐 여백 없이 한 장처럼 보여 줘요
            ratio = hw_ratio(media.get(image_key) or b"") or 1.0
            extra = {"join": {"prev": panel["index"] - 1, "overlap": round(canvas[1], 4), "prev_overlap": round(canvas[2], 4),
                              "margin": round(canvas[1] * ratio * 100, 3)}}
        elif canvas:
            extra = {"join_failed": "이어 그린 그림이 검사를 통과하지 못해 앞 컷과 겹치지 않고 따로 보여요. 이 컷을 다시 그려 주세요."}
        if anchor and passed and s.color_match > 0:
            raw = media.get(image_key)
            matched = match_colors(raw, anchor, s.color_match) if raw else None
            if matched:
                extra = {"raw_image": image_key, "color_matched": True}
                image_key = media.put(f"{key_base}/{panel['index']:03d}-cm.png", matched)
        out = {
            **panel,
            "prompt": prompt,
            "aspect": aspect,
            "model": model or images_default_model(images),
            "image": image_key,
            "score": best["score"],
            "defects": best["defects"],
            "passed": passed,
            "candidates": [{"image": c["image"], "score": c["score"]} for c in cands],
            "drawn_in": artifact_id,
            "scene_ref": bool(anchor),
            "face_refs": [c["id"] for c in face_cast],
            "prop_refs": [p["key"] for p in part_refs if p.get("key")],
            **repair,
            **extra,
            **({"stalled": "같은 치명 결함이 두 번 연달아 나와 더 그리지 않았어요. 인물 시트나 지시를 고친 뒤 다시 그려 주세요."} if stalled else {}),
        }
        out.pop("variants", None)
        return out, local

    todo = [p for p in plan["panels"] if not redraw or p["index"] in redraw]
    if payload.get("keep_adopted"):
        todo = []  # 고른 모델의 시험 컷 그림만 옮기고 새로 그리지 않아요

    # 한 장씩 확인 장면: 대표가 고른 장면은 아직 안 그린 컷을 한 번에 한 장만 그려요.
    # 대표가 보고 '다음 컷'을 누르면 다음 한 장을 그려요. 다른 장면은 그대로 자동으로 그려요.
    step_scenes = sorted({int(x) for x in (payload["step_scenes"] if "step_scenes" in payload else prev.get("step_scenes") or [])
                          if isinstance(x, int) or str(x).isdigit()})
    step_waiting: list[int] = []
    if step_scenes and not test_run and not compare:
        kept: list[dict[str, Any]] = []
        started: set[int] = set()
        for p in todo:
            sc = p.get("scene")
            if sc in step_scenes and not p.get("image"):
                if sc in started:
                    continue  # 이 장면은 이번에 한 장만
                started.add(sc)
                step_waiting.append(p["index"])
            kept.append(p)
        todo = kept

    # 같은 장면의 앞 컷(합격한 그림)을 다음 컷의 참고 그림으로 넣어 장소·빛·옷·위치를 이어 그려요.
    # 떨어진 그림은 참고로 넘기지 않아요 (CLAUDE.md 1-5).
    passed_by_index: dict[int, dict[str, Any]] = {
        p["index"]: p for p in plan["panels"] if p.get("image") and p.get("passed") and not (redraw and p["index"] in redraw)
    }
    lock = threading.Lock()

    def anchor_for(panel: dict[str, Any]) -> bytes | None:
        if not s.scene_refs or not isinstance(panel.get("scene"), int):
            return None
        with lock:
            # 인물이 시트와 다르다고 적힌 컷은 앞 컷 참고로 쓰지 않아요. 틀린 얼굴이 다음 컷으로 번져 갔어요.
            prev_panels = [p for i, p in passed_by_index.items() if i < panel["index"] and p.get("scene") == panel["scene"]
                           and not identity_defects(p.get("defects") or [])]
        if not prev_panels:
            return None
        return media.get(max(prev_panels, key=lambda p: p["index"])["image"])

    def join_for(panel: dict[str, Any]) -> bytes | None:
        """이어지는 컷이면 바로 위 컷(합격한 그림)을 돌려줘요. 위 컷이 떨어졌으면 따로 그려요 (틀린 그림을 이어받지 않아요)."""
        j = links.get(panel["index"])
        if j is None:
            return None
        with lock:
            up = passed_by_index.get(j)
        return media.get(up["image"]) if up else None

    def draw_saved(panel: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        """끝난 컷은 바로 저장해요. 다시 시작한 작업은 저장된 컷을 그대로 쓰고 남은 컷만 그려요."""
        key = f"{ck_base}/panel-{panel['index']:03d}.json"
        done = _load_json(media, key)
        if done and (done.get("out", {}).get("image") or done.get("out", {}).get("blocked")):
            out, local = done["out"], done.get("costs") or []
        else:
            out, local = draw(panel, anchor_for(panel), join_for(panel))
            _save_json(media, key, {"out": out, "costs": local})
        if out.get("image") and out.get("passed"):
            with lock:
                passed_by_index[out["index"]] = out
        return out, local

    def draw_scene(group: list[dict[str, Any]]) -> list[tuple[dict[str, Any], list[dict[str, Any]]]]:
        return [draw_saved(p) for p in group]

    groups = scene_groups(todo)
    resumed = sum(1 for p in todo if _load_json(media, f"{ck_base}/panel-{p['index']:03d}.json"))
    step = "시험 컷 그리는 중" if test_run else "장면별로 컷 그리는 중"
    try:
        results = [r for g in _map_progress(ctx, s.parallel, draw_scene, groups, step + (f" (끝난 {resumed}컷 이어서)" if resumed else "")) for r in g]
    except BaseException as e:
        # 멈춰도 그때까지 끝난 컷은 화면에 보여 줘요. '이어서 그리기'를 누르면 다음 컷부터 그려요.
        done = [d["out"] for p in todo if (d := _load_json(media, f"{ck_base}/panel-{p['index']:03d}.json")) and d.get("out", {}).get("image")]
        e.partial_body = {  # type: ignore[attr-defined]
            "kind": "art_partial",
            "panels": [{k: d.get(k) for k in ("index", "image", "score", "passed", "description")} for d in sorted(done, key=lambda d: d["index"])],
            "drawn": len(done),
            "total": len(todo),
        }
        raise
    drawn = {p["index"]: p for p, _ in results}
    for _, local in results:
        costs.extend(local)

    panels = [drawn.get(p["index"], p) for p in plan["panels"]]
    pending = [p["index"] for p in panels if not p.get("image") and not p.get("blocked")]
    blocked = [{"index": p["index"], "note": p["blocked"]} for p in panels if p.get("blocked") and not p.get("image")]
    flagged = [p["index"] for p in panels if p.get("image") and not p.get("passed")]
    scores = [p["score"] for p in panels if p.get("image") and "score" in p]
    body = {
        "kind": "art",
        "style_prompt": style,
        "characters": list(chars.values()),
        "scenes": plan.get("scenes") or [],
        "story_check": plan.get("story_check") or {},
        "panels": panels,
        "flagged": flagged,
        "rhythm_warnings": rhythm_warnings(panels),
        "redrawn": [] if test_run or payload.get("keep_adopted") else redraw,
        "join_added": join_added,
        "strips": strips(panels) if s.join_strips else [],
        "step_scenes": step_scenes,
        "step_waiting": step_waiting,
        "pending": pending,
        "blocked": blocked,
        "test_panels": redraw if test_run else (prev.get("test_panels") or []),
        "model": model,
        "compare_models": compare,
        "summary": {
            "panels": len(panels),
            "drawn": len(panels) - len(pending),
            "passed": len(panels) - len(pending) - len(flagged),
            "average_score": round(sum(scores) / len(scores), 1) if scores else 0,
            # 인물 일관성 지표: 전후 비교에 써요
            "identity_flagged": sum(1 for p in panels if p.get("image") and identity_defects(p.get("defects") or [])),
            "identity_repairs": sum(1 for p in panels if p.get("identity_repair")),
            "identity_repaired": sum(1 for p in panels if (p.get("identity_repair") or {}).get("passed")),
        },
        "text_models": {"plan": getattr(plan_llm, "model", None), "check": getattr(check_llm, "model", None)},
        "props": [{"id": p["id"], "name": p["name"], "card": p["key"]} for p in prop_cards.values()],
    }
    return body, list(costs)


def _inputs_text(ctx: dict[str, Any]) -> str:
    return "\n\n".join(f"## 승인된 앞 단계: {label}\n{text}" for label, text in ctx["inputs"])


# ── ⑧ 말풍선 ─────────────────────────────────────────────────────────

TRANSLATE_SCHEMA = _obj(
    {
        "lines": _arr(_obj({"id": _STR, "en": _STR, "note": _STR})),
        "sfx": _arr(_obj({"panel": _INT, "en": _STR})),
        "alts": _arr(_obj({"panel": _INT, "en": _STR})),
        "glossary": _arr(_obj({"ko": _STR, "en": _STR, "note": _STR})),
    }
)

TRANSLATE_TASK = """# 과제: ⑧ 말풍선 준비 — 영어 대사

아래 한국어 대사를 미국 독자가 읽는 자연스러운 영어 구어체로 다시 써라. 직역하지 말고 인물 말투를 지켜라.
- lines: 모든 id에 하나씩. en은 25단어 이내. note에는 의미가 빠지거나 더해진 곳, 없으면 빈 문자열.
- sfx: 효과음이 있는 컷마다 영어 의성어.
- alts: 장면 설명이 있는 컷마다 영어 한두 문장(화면낭독기용 그림 설명). 인물 이름은 용어집 표기를 따른다.
- glossary: 이번 회에 나온 인물 이름(로마자 표기), 호칭(어떻게 옮겼는지. 예: 선배 → 이름으로 부름), 한국 고유 용어의 한국어 → 영어와 짧은 풀이. 지난 회 용어집 항목도 이어 쓴다.
{banned}
{rules}
{glossary}
## 대사 (id [화자] 한국어)
{lines}

## 효과음 (컷: 한국어)
{sfx}

## 장면 설명 (컷: 한국어)
{alts}
"""

LAYOUT_SCHEMA = _obj(
    {
        "bubbles": _arr(
            _obj(
                {
                    "line": _INT,
                    "shape": {"type": "string", "enum": ["speech", "thought", "shout", "whisper", "narration"]},
                    "x": _NUM,
                    "y": _NUM,
                    "w": _NUM,
                    "h": _NUM,
                    "has_tail": _BOOL,
                    "tail_x": _NUM,
                    "tail_y": _NUM,
                }
            )
        ),
        "sfx": _obj({"present": _BOOL, "x": _NUM, "y": _NUM, "size": _NUM, "angle": _NUM}),
    }
)

LAYOUT_TASK = """# 과제: 말풍선 배치

첨부한 완성 컷에 아래 대사의 말풍선과 효과음을 배치하라. 지침 L-1~L-5를 지켜라.
- 얼굴, 손, 핵심 소품을 가리지 않는다. 빈 하늘, 벽, 어두운 곳, 컷 위쪽을 우선한다.
- 읽는 순서는 위에서 아래, 왼쪽에서 오른쪽. line은 아래 목록의 번호(0부터).
- 모든 좌표는 컷 너비·높이에 대한 퍼센트(0~100), 원점은 왼쪽 위. x, y는 말풍선의 왼쪽 위, w, h는 크기. 가장자리에서 3% 안쪽.
- 한국어와 영어 중 긴 쪽이 들어가게 크기를 잡아라. 내레이션과 화면 밖 화자는 has_tail=false.
- 꼬리 끝(tail_x, tail_y)은 말하는 인물의 입이나 머리 쪽. 효과음이 없으면 sfx.present=false.

## 대사
{lines}

## 효과음
{sfx}
"""


def run_lettering(ctx: dict[str, Any], llm: JSONModel, media: Media, s: ArtSettings) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    costs = Costs()
    art = ctx["input_bodies"].get("art") or {}
    if art.get("kind") != "art":
        raise StageInputError("승인된 작화 결과가 없어요. 작화 단계를 먼저 승인해 주세요.")
    system = render_guidelines(ctx["guidelines"])
    panels = art["panels"]

    lines = []
    for p in panels:
        for li, d in enumerate(p.get("dialogue") or []):
            lines.append((f"{p['index']}-{li}", d["speaker"], d["text"]))
    sfx_in = [(p["index"], p["sfx"]) for p in panels if p.get("sfx")]
    # 화면낭독기용 장면 설명 (예전 작화 준비 결과에는 없어요)
    alt_in = [(p["index"], p["alt"].strip()) for p in panels if (p.get("alt") or "").strip()]

    en: dict[str, str] = {}
    notes: list[dict[str, str]] = []
    sfx_en: dict[int, str] = {}
    alt_en: dict[int, str] = {}
    prev_glossary = ctx.get("prev_glossary") or []
    glossary: list[dict[str, str]] = merge_glossary(prev_glossary, [])
    banned = banned_terms_en(ctx)
    polish: dict[str, Any] = {}
    # 영어 대사(번역 + 다듬기)는 끝나면 바로 저장해요. 말풍선 배치 중에 끊겨 다시 시작하면 저장된 대사를 그대로 써요 (CLAUDE.md 1-1)
    _ep = ctx["episode"]["number"] if ctx.get("episode") else 0
    ck_base = f"series/{ctx['series']['id']}/ep{_ep:03d}/lettering/{ctx['artifact_id']}/_progress"
    if lines or sfx_in or alt_in:
        saved = _load_json(media, f"{ck_base}/english.json")
        draft = _load_json(media, f"{ck_base}/draft.json")
        if saved:
            costs.extend(saved.get("costs") or [])
            en, sfx_en = saved["en"], {int(k): v for k, v in saved["sfx_en"].items()}
            alt_en = {int(k): v for k, v in (saved.get("alt_en") or {}).items()}
            notes, glossary, polish = saved["notes"], saved["glossary"], saved.get("polish") or {}
        else:
            if draft:
                costs.extend(draft.get("costs") or [])
                data = draft["data"]
            else:
                task = TRANSLATE_TASK.format(
                    banned=("- 영어 금지 표현 (쓰지 않는다): " + "; ".join(banned)) if banned else "",
                    rules=LOCALIZE_RULES,
                    glossary=glossary_text(prev_glossary),
                    lines="\n".join(f"{i} [{sp}] {t}" for i, sp, t in lines) or "(없음)",
                    sfx="\n".join(f"{i}: {t}" for i, t in sfx_in) or "(없음)",
                    alts="\n".join(f"{i}: {t}" for i, t in alt_in) or "(없음)",
                )
                plot = ctx["input_bodies"].get("plot") or {}
                if isinstance(plot.get("markdown"), str):
                    task += "\n\n## 참고: 승인된 대본 (맥락용)\n" + plot["markdown"][:20000]
                if ctx.get("instruction"):
                    task += f"\n\n## 대표의 추가 지시 (가장 우선)\n{ctx['instruction']}"
                _report(ctx, "영어 대사 쓰는 중")
                r = llm.json(system, task, TRANSLATE_SCHEMA)
                costs.add(r.result.cost_entry())
                data = r.data
                _save_json(media, f"{ck_base}/draft.json", {"data": data, "costs": [r.result.cost_entry()]})
            en = {x["id"]: x["en"] for x in data["lines"]}
            notes = [{"id": x["id"], "note": x["note"]} for x in data["lines"] if x.get("note")]
            sfx_en = {x["panel"]: x["en"] for x in data["sfx"]}
            alt_en = {x["panel"]: x["en"].strip() for x in data.get("alts") or [] if (x.get("en") or "").strip()}
            glossary = merge_glossary(prev_glossary, data.get("glossary") or [])

            # 다듬기 검사: 미국 원어민 편집자 눈으로 어색한 대사만 고쳐요. 실패해도 번역은 그대로 써요
            if lines:
                try:
                    _report(ctx, "미국 독자 눈으로 다듬는 중")
                    pr = llm.json(
                        system,
                        polish_task(
                            source="\n".join(f"{i} [{sp}] {t}" for i, sp, t in lines),
                            english="\n".join(f"{i} {en.get(i, '')}" for i, _, _ in lines),
                            fix_shape="id는 고칠 대사의 id, replace는 그 말풍선의 고친 영어 대사 전체(25단어 이내), find는 빈 문자열.",
                            banned=banned,
                            glossary=glossary,
                            max_fixes=max(5, len(lines) // 3),
                        ),
                        POLISH_SCHEMA,
                        effort=s.check_effort,
                        max_tokens=16000,
                    )
                    costs.add(pr.result.cost_entry())
                    en, applied = apply_line_fixes(en, pr.data.get("fixes") or [])
                    polish = {"verdict": pr.data.get("verdict") or "", "applied": applied}
                except Exception as e:  # noqa: BLE001 - 다듬기는 덤이에요. 실패해도 번역 결과를 지키고 알려요
                    polish = {"verdict": "", "applied": [], "error": f"다듬기 검사를 못 했어요: {str(e)[:200]}"}
            _save_json(
                media,
                f"{ck_base}/english.json",
                {"en": en, "sfx_en": {str(k): v for k, v in sfx_en.items()}, "alt_en": {str(k): v for k, v in alt_en.items()}, "notes": notes, "glossary": glossary, "polish": polish, "costs": list(costs)},
            )
        # 금지 표현이 남았는지 코드로 세요 (돈이 들지 않는 검사)
        for lid, text in en.items():
            for term in banned_hits(text, banned):
                notes.append({"id": lid, "note": f"영어 금지 표현 '{term}'이 들어 있어요. 고친 뒤 승인해 주세요."})

    covered_below = {q["join"]["prev"]: q["join"].get("prev_overlap", 0) for q in panels if q.get("join")}

    def place(p: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        local: list[dict[str, Any]] = []
        dialogue = p.get("dialogue") or []
        out = {
            "index": p["index"],
            "image": p["image"],
            "height": p.get("height", "normal"),
            "gap_before": "none" if p.get("join") else p.get("gap_before", "normal"),
            "description": p.get("description", ""),
            **({"alt": {"ko": p["alt"].strip(), "en": alt_en.get(p["index"], "")}} if (p.get("alt") or "").strip() else {}),
            "score": p.get("score"),
            "defects": p.get("defects", []),
            "bubbles": [],
            "sfx": None,
            **({"join": p["join"]} if p.get("join") else {}),
            **({"effect": p["effect"]} if p.get("effect") in ("focus", "speed", "flash") else {}),
        }
        # 이어지는 컷: 위쪽 띠는 앞 컷 아래에 겹쳐 보이고, 아래 컷이 이어지면 아래쪽 띠가 가려져요. 말풍선은 그 밖에 둬요.
        top = (p["join"]["overlap"] * 100 + 2) if p.get("join") else 3
        bottom = 97 - (covered_below.get(p["index"], 0) * 100)
        if not dialogue and not p.get("sfx"):
            return out, local
        image = media.get(p["image"])
        listing = "\n".join(
            f"{li}. [{d['speaker']}] {d['text']} / {en.get(str(p['index']) + '-' + str(li), '')}" for li, d in enumerate(dialogue)
        )
        r = llm.json(
            system,
            LAYOUT_TASK.format(lines=listing or "(없음)", sfx=f"{p.get('sfx')} / {sfx_en.get(p['index'], '')}" if p.get("sfx") else "(없음)"),
            LAYOUT_SCHEMA,
            images=[thumbnail(image)] if image else None,
            effort=s.check_effort,
            max_tokens=8000,
        )
        local.append(r.result.cost_entry())
        placed = {b["line"]: b for b in r.data["bubbles"] if 0 <= b["line"] < len(dialogue)}
        for li, d in enumerate(dialogue):
            b = placed.get(li) or {"shape": "speech", "x": 6, "y": 4 + 14 * li, "w": 50, "h": 12, "has_tail": False, "tail_x": 0, "tail_y": 0}
            bh = _clip(b["h"], 5, 60)
            by = _clip(b["y"], top, max(top, bottom - bh))
            out["bubbles"].append(
                {
                    "speaker": d["speaker"],
                    "shape": "narration" if d["speaker"] == "narration" else b["shape"],
                    "text": {"ko": d["text"], "en": en.get(f"{p['index']}-{li}", "")},
                    "box": {"x": _clip(b["x"], 3, 97), "y": by, "w": _clip(b["w"], 8, 94), "h": bh},
                    "tail": {"x": _clip(b["tail_x"]), "y": _clip(b["tail_y"])} if b["has_tail"] else None,
                }
            )
        sx = r.data["sfx"]
        if p.get("sfx"):
            out["sfx"] = {
                "text": {"ko": p["sfx"], "en": sfx_en.get(p["index"], "")},
                "x": _clip(sx["x"] if sx["present"] else 70),
                "y": _clip(sx["y"] if sx["present"] else 15),
                "size": _clip(sx["size"] if sx["present"] else 10, 4, 30),
                "angle": _clip(sx["angle"] if sx["present"] else -8, -45, 45),
            }
        return out, local

    results = _map_progress(ctx, s.parallel, place, panels, "말풍선 배치 중")
    for _, local in results:
        costs.extend(local)
    body = {
        "kind": "lettered",
        "panels": [p for p, _ in results],
        "glossary": glossary,
        "translation_notes": notes,
        **({"polish": polish} if polish else {}),
    }
    # 작품 문체 프로필의 말풍선 글자 수 상한을 넘은 말풍선 (돈이 들지 않는 글자 세기)
    vc = bubble_checks(body["panels"], voice_of(ctx.get("series")))
    if vc:
        body["voice_checks"] = vc
    return body, list(costs)


# ── ⑨ 검수 ───────────────────────────────────────────────────────────

RUBRIC = {"Q-1": 15, "Q-2": 10, "Q-3": 15, "Q-4": 15, "Q-5": 20, "Q-6": 10, "Q-7": 10, "Q-8": 5}
RUBRIC_LABEL = {
    "Q-1": "훅과 절단",
    "Q-2": "전개 리듬",
    "Q-3": "대사 자연스러움",
    "Q-4": "캐릭터 일관성",
    "Q-5": "AI 티 없음",
    "Q-6": "한국 고증",
    "Q-7": "레터링 가독성",
    "Q-8": "화풍 통일",
}

REVIEW_SCHEMA = _obj(
    {
        "items": _arr(_obj({"code": {"type": "string", "enum": list(RUBRIC)}, "score": _INT, "evidence": _STR})),
        "defects": _arr(
            _obj(
                {
                    "severity": {"type": "string", "enum": ["critical", "major", "minor"]},
                    "panel": _INT,
                    "rule": _STR,
                    "note": _STR,
                }
            )
        ),
        "fixes": _arr(_STR),
        "summary": _STR,
    }
)

REVIEW_TASK = """# 과제: ⑨ 검수 — 고정 채점표

아래 회차를 지침의 채점표(Q-1~Q-8)로 채점하라. 항목마다 만점을 넘지 않게 점수를 주고, 근거에 컷 번호와 규칙 코드를 적어라.
만점: {rubric}
- 자동 검사 결과(컷별 그림 점수와 결함, 금지 표현)는 사실로 받아들이고 점수에 반영하라.
- defects: 치명/주요/경미, 컷 번호(회차 전체면 0), 규칙 코드, 설명. fixes: 다음 수정 라운드에서 할 일, 우선순위 순.
- summary: 대표에게 보여줄 두세 문장.

## 컷 (번호, 높이, 그림 점수, 그림 결함, 장면, 대사 한국어 / 영어)
{panels}

## 자동 검사
{auto}
"""


def _banned_hits(body: dict[str, Any], terms: list[dict[str, Any]]) -> list[dict[str, Any]]:
    hits = []
    for p in body["panels"]:
        for b in p["bubbles"]:
            for t in terms:
                text = b["text"]["ko"] if t["kind"] == "dialogue_ko" else b["text"]["en"] if t["kind"] == "dialogue_en" else None
                if text and t["term"].lower() in text.lower():
                    hits.append({"panel": p["index"], "kind": t["kind"], "term": t["term"], "text": text})
    return hits


REVIEW_SHEET_CELLS = 9  # 검수에 보낼 컷 모음 한 장에 넣는 컷 수


def run_review(ctx: dict[str, Any], llm: JSONModel, s: ArtSettings, media: Media | None = None) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    costs = Costs()
    lettered = ctx["input_bodies"].get("lettering") or {}
    if lettered.get("kind") != "lettered":
        raise StageInputError("승인된 말풍선 결과가 없어요. 말풍선 단계를 먼저 승인해 주세요.")
    panels = lettered["panels"]

    banned = _banned_hits(lettered, ctx.get("banned_terms") or [])
    # 인물·스토리 기준으로 합격한 컷(passed)은 점수가 낮아도 '합격선 아래'로 세지 않아요
    low = [p["index"] for p in panels if (p.get("score") or 0) < s.pass_score and not p.get("passed")]
    crowded = [p["index"] for p in panels if len(p["bubbles"]) > 3]
    art_critical = [
        {"panel": p["index"], "rule": d["code"], "note": d["note"]}
        for p in panels
        for d in p.get("defects") or []
        if d["severity"] == "critical"
    ]
    missing_en = [p["index"] for p in panels for b in p["bubbles"] if not b["text"]["en"]]
    vc = bubble_checks(panels, voice_of(ctx.get("series")))
    auto = {
        "banned_terms": banned,
        "panels_below_pass": low,
        "panels_over_3_bubbles": crowded,
        "art_critical_defects": art_critical,
        "panels_missing_english": sorted(set(missing_en)),
        **({"bubbles_over_cap": [{k: o[k] for k in ("panel", "chars", "cap", "text")} for o in vc["over"]]} if vc else {}),
    }

    def row(p: dict[str, Any]) -> str:
        talk = " | ".join(f"[{b['speaker']}] {b['text']['ko']} / {b['text']['en']}" for b in p["bubbles"])
        defects = "; ".join(f"{d['code']}({d['severity']}) {d['note']}" for d in p.get("defects") or [])
        return f"{p['index']}. ({p['height']}) 점수 {p.get('score')} 결함: {defects or '없음'} | 장면: {p['description']} | 대사: {talk or '없음'}"

    task = REVIEW_TASK.format(
        rubric=", ".join(f"{k} {RUBRIC_LABEL[k]} {v}점" for k, v in RUBRIC.items()),
        panels="\n".join(row(p) for p in panels),
        auto=json.dumps(auto, ensure_ascii=False, indent=2),
    )
    # 실제 컷 그림을 모두 봐요. 9컷씩 번호를 붙인 한 장으로 묶어 회차 전체(50~70컷)를 적은 비용으로 봐요.
    # (예전에는 24컷만 골라 384px로 봐서 나머지 컷의 결함을 못 봤어요)
    shown: list[int] = []
    pics: list[bytes] = []
    if media is not None:
        drawn = [(p["index"], data) for p in panels if p.get("image") and (data := media.get(p["image"]))]
        for i in range(0, len(drawn), REVIEW_SHEET_CELLS):
            chunk = drawn[i : i + REVIEW_SHEET_CELLS]
            pics.append(contact_sheet(chunk))
            shown += [idx for idx, _ in chunk]
    if shown:
        task += (
            f"\n\n## 첨부한 컷 그림\n첨부 그림은 컷을 {REVIEW_SHEET_CELLS}개씩 묶은 모음이고, 각 칸 왼쪽 위 숫자가 컷 번호다 "
            f"({shown[0]}~{shown[-1]}컷, 모두 {len(shown)}컷). "
            "Q-4 캐릭터 일관성, Q-5 AI 티, Q-6 고증, Q-8 화풍 통일은 그림을 직접 보고 채점하고, 앞뒤 컷이 이야기로 이어지는지(장소·빛·옷·인물 위치)도 Q-2에서 본다. 근거에 컷 번호를 적어라."
        )
    if ctx.get("instruction"):
        task += f"\n\n## 대표의 추가 지시\n{ctx['instruction']}"
    _report(ctx, "채점표로 검수 중")
    system = render_guidelines(ctx["guidelines"])

    def score_once() -> tuple[dict[str, Any], dict[str, int]]:
        r = llm.json(system, task, REVIEW_SCHEMA, images=pics or None)
        costs.add(r.result.cost_entry())
        sc = {k: 0 for k in RUBRIC}
        for it in r.data["items"]:
            if it.get("code") in RUBRIC:
                sc[it["code"]] = max(0, min(RUBRIC[it["code"]], int(it["score"])))
        return r.data, sc

    # 점수 흔들림 막기 (04번 6.2): 두 번 채점해 5점 넘게 다르면 한 번 더 채점하고 항목별 가운데 값을 써요.
    runs = [score_once()]
    if s.review_rounds >= 2:
        runs.append(score_once())
        if abs(sum(runs[0][1].values()) - sum(runs[1][1].values())) > 5:
            runs.append(score_once())
    data = runs[0][0]
    median_scores = {k: sorted(run[1][k] for run in runs)[len(runs) // 2] for k in RUBRIC}

    scores = median_scores
    evidence = {k: "" for k in RUBRIC}
    for it in data["items"]:
        if it.get("code") in RUBRIC:
            evidence[it["code"]] = it["evidence"]
    defects = data["defects"] + [{"severity": "critical", **d} for d in art_critical if not any(x["panel"] == d["panel"] and x["severity"] == "critical" for x in data["defects"])]
    total = sum(scores.values())
    critical = [d for d in defects if d["severity"] == "critical"]
    passed = total >= 80 and scores["Q-5"] >= 16 and not critical

    md = [
        f"# 검수 결과: {'합격' if passed else '불합격'} ({total}/100)",
        "",
        data["summary"],
        "",
        "| 항목 | 점수 | 근거 |",
        "| --- | --- | --- |",
        *[f"| {k} {RUBRIC_LABEL[k]} | {scores[k]}/{RUBRIC[k]} | {evidence[k].replace('|', '/')} |" for k in RUBRIC],
        "",
        "합격 기준: 80점 이상, AI 티 없음 16점 이상, 치명 결함 0개.",
        "",
        "## 결함",
        *([f"- [{ {'critical': '치명', 'major': '주요', 'minor': '경미'}[d['severity']] }] {d['panel'] or '전체'}컷 {d['rule']}: {d['note']}" for d in defects] or ["- 없음"]),
        "",
        "## 수정 지시",
        *([f"{i + 1}. {f}" for i, f in enumerate(data["fixes"])] or ["- 없음"]),
        "",
        "## 자동 검사",
        f"- 금지 표현: {len(banned)}건" + ("".join(f"\n  - {h['panel']}컷 '{h['term']}' ({h['kind']})" for h in banned)),
        f"- 그림 점수 미달 컷: {', '.join(map(str, low)) or '없음'}",
        f"- 말풍선 4개 이상 컷: {', '.join(map(str, crowded)) or '없음'}",
        f"- 영어 대사 빠진 컷: {', '.join(map(str, auto['panels_missing_english'])) or '없음'}",
        *(
            [f"- 글자 수 상한(대사 {vc['caps']['dialogue']}자, 내레이션 {vc['caps']['narration']}자)을 넘은 말풍선: {len(vc['over'])}개"
             + "".join(f"\n  - {o['panel']}컷 {o['chars']}자: {o['text']}" for o in vc["over"][:10])]
            if vc
            else []
        ),
    ]
    body = {
        "kind": "review",
        "markdown": "\n".join(md),
        "passed": passed,
        "total": total,
        "scores": scores,
        "defects": defects,
        "fixes": data["fixes"],
        "score_runs": [sum(run[1].values()) for run in runs],
        "auto_checks": auto,
    }
    return body, list(costs)

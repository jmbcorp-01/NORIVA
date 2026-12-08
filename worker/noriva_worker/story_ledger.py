"""줄거리 장부 (docs/02 8장, W-4).

회차 플롯을 승인할 때마다 그 회차까지의 상태를 한 줄씩 쌓아요: 이번 회차 요약, 1화부터의 압축 줄거리,
절단 유형, 고구마·사이다 흐름, 열린 떡밥(심은 화, 회수 예정 화), 호칭·관계, 인물 상태, 확정된 사실.
다음 회차의 플롯·집필·퇴고와 ②+ 다음 부 설계가 이 장부를 읽어서 앞 3화보다 먼 이야기도 잊지 않아요.

비용 규칙 (CLAUDE.md 1-1): 회차 하나를 정리할 때마다 바로 저장해요. 끊긴 뒤 다시 돌리면
이미 정리했고 플롯도 그대로인 회차는 건너뛰고, 빠지거나 플롯이 바뀐 회차부터 이어서 정리해요.
"""

from __future__ import annotations

import json
import re
from typing import Any, Callable

from .visual import _arr, _obj

_STR = {"type": "string"}
_INT = {"type": "integer"}

# 설렘·웃음은 로맨스·코믹다운 절단이에요. 폭로·위기만 있으면 모든 장르가 스릴러식으로 끊겨요
CUTS = ["폭로", "위기", "대사", "등장", "선택", "설렘", "웃음", "기타"]
FLOWS = ["고구마", "사이다", "보통"]

LEDGER_SCHEMA = _obj(
    {
        "summary": _STR,
        "story_so_far": _STR,
        "cut": {"type": "string", "enum": CUTS},
        "flow": {"type": "string", "enum": FLOWS},
        "big_event": {"type": "boolean"},
        "open_threads": _arr(_obj({"name": _STR, "planted": _INT, "due": _INT, "note": _STR})),
        "closed_threads": _arr(_STR),
        "relations": _arr(_obj({"a": _STR, "b": _STR, "call": _STR, "speech": _STR, "state": _STR})),
        "characters": _arr(_obj({"name": _STR, "state": _STR})),
        "facts": _arr(_STR),
    }
)

LEDGER_SYSTEM = """당신은 한국 웹툰·웹소설 연재팀의 기록 담당 편집자다. 승인된 회차 대본을 읽고 연재 장부를 갱신한다.
- 대본에 실제로 일어난 일만 적는다. 새 사건이나 설정을 지어내지 않는다.
- 이전 장부의 내용은 이번 회차에서 바뀐 것만 고치고 나머지는 그대로 이어 적는다.
- 쉬운 한국어로 짧게 쓴다."""

LEDGER_TASK = """# 과제: {number}화까지의 줄거리 장부 갱신

아래 '이번 회차 대본'을 읽고 장부를 채워라.
- summary: 이번 회차에 일어난 일 2~3문장 (누가 무엇을 해서 무엇이 바뀌었나)
- story_so_far: 1화부터 {number}화까지의 줄거리를 1,500자 안으로 압축. 이전 장부의 story_so_far에 이번 회차를 더해 다시 줄인다. 오래된 일은 더 짧게.
- cut: 이번 회차 마지막 장면의 절단 유형 (폭로, 위기, 대사, 등장, 선택, 설렘, 웃음, 기타). 설렘은 두 사람의 거리가 확 가까워지거나 마음이 들킨 순간, 웃음은 웃음이 터지는 반전으로 끝난 것
- flow: 이번 회차가 주인공이 답답하게 당하는 회차면 고구마, 통쾌하게 반격·해결하면 사이다, 아니면 보통
- big_event: 판을 바꾸는 큰 사건(정체 폭로, 큰 전투, 관계의 결정적 변화, 중간 보스 등)이 있으면 true
- open_threads: 아직 회수하지 않은 모든 떡밥. 이전 장부의 열린 떡밥 + 이번에 새로 심은 떡밥 − 이번에 회수한 떡밥. planted는 심은 화, due는 스토리·부 설계의 떡밥 장부에 적힌 회수 예정 화(모르면 0)
- closed_threads: 이번 회차에 회수한 떡밥 이름
- relations: 주요 인물 쌍마다 서로 부르는 호칭(call), 존댓말/반말(speech), 관계 상태(state). 이번에 바뀐 것을 반영
- characters: 주요 인물마다 지금 상태(위치, 부상, 알게 된 비밀, 감정) 한 줄
- facts: 앞으로 어기면 안 되는 확정된 사실(나이, 날짜, 세계 규칙, 죽은 인물 등). 이전 것 + 새로 확정된 것, 많아야 40개

## 승인된 스토리 (결말 설계와 떡밥 장부)
{story}

## 이전 장부 ({prev_label})
{prev}

## 이번 회차 대본 ({number}화)
{plot}
"""

STORY_CHARS = 14000
PLOT_CHARS = 14000


def build_entry(model: Any, number: int, story: str, prev: dict[str, Any] | None, plot: str) -> tuple[dict[str, Any], dict[str, Any]]:
    """회차 하나를 정리해요. (장부 한 줄, 비용 기록)"""
    task = LEDGER_TASK.format(
        number=number,
        story=story[:STORY_CHARS] or "(없음)",
        prev_label=f"{number - 1}화까지" if prev else "없음, 이번이 첫 회차",
        prev=json.dumps(prev, ensure_ascii=False) if prev else "(없음)",
        plot=plot[:PLOT_CHARS],
    )
    r = model.json(LEDGER_SYSTEM, task, LEDGER_SCHEMA, effort="low", max_tokens=8000)
    data = clean_entry(r.data)
    return data, r.result.cost_entry()


def clean_entry(d: dict[str, Any]) -> dict[str, Any]:
    out = dict(d or {})
    out["cut"] = out.get("cut") if out.get("cut") in CUTS else "기타"
    out["flow"] = out.get("flow") if out.get("flow") in FLOWS else "보통"
    for t in out.get("open_threads") or []:
        for k in ("planted", "due"):
            if not isinstance(t.get(k), int) or t[k] <= 0:
                t[k] = None
    out["facts"] = list(out.get("facts") or [])[:40]
    return out


def run_ledger(
    ctx: dict[str, Any],
    model: Any,
    save: Callable[[dict[str, Any], dict[str, Any]], None],
    report: Callable[..., None] | None = None,
) -> tuple[int, list[dict[str, Any]]]:
    """승인된 플롯이 있는 회차를 1화부터 순서대로 정리해요. (새로 정리한 회차 수, 비용 기록)

    ctx["episodes"]: 번호 순서의 [{number, episode_id, plot_id, plot, saved: {plot_id, entry} | None}]
    save(ep, entry): 회차 하나를 정리하자마자 저장해요 (끊겨도 다음에 이어서)."""
    costs: list[dict[str, Any]] = []
    prev: dict[str, Any] | None = None
    dirty = False
    done = 0
    eps = ctx["episodes"]
    for i, ep in enumerate(eps):
        saved = ep.get("saved")
        if not dirty and saved and saved.get("plot_id") == ep["plot_id"]:
            prev = saved["entry"]
            continue
        # 여기서부터는 앞 회차가 바뀌었거나 처음 정리하는 회차라 뒤를 모두 새로 정리해요
        dirty = True
        if report:
            report(f"{ep['number']}화 정리 중", i, len(eps))
        entry, cost = build_entry(model, ep["number"], ctx.get("story", ""), prev, ep["plot"])
        costs.append(cost)
        save(ep, entry)
        prev = entry
        done += 1
    return done, costs


# ── 다음 회차에 넘기는 장부 ──


def ledger_musts(rows: list[dict[str, Any]], number: int) -> list[str]:
    """장부에서 이번 회차(number)가 꼭 지킬 것을 코드로 계산해요 (S-2 절단 3연속 금지, S-6 고구마 2화 한도, W-3 떡밥 회수, S-9 10화마다 큰 사건).
    rows: number보다 앞선 회차의 장부 줄 [{number, entry}], 번호 순서."""
    if not rows:
        return []
    out: list[str] = []
    last = rows[-1]["entry"]
    recent = [r["entry"] for r in rows[-2:]]
    cuts = [e.get("cut") for e in recent]
    if len(cuts) == 2 and cuts[0] == cuts[1] and cuts[0] in CUTS and cuts[0] != "기타":
        out.append(f"직전 두 회차가 모두 '{cuts[0]}' 절단이에요. 이번 회차는 다른 절단 유형으로 끝낸다 (S-2).")
    flows = [e.get("flow") for e in recent]
    if len(flows) == 2 and flows == ["고구마", "고구마"]:
        out.append("고구마가 2화 이어졌어요. 이번 회차에는 그보다 큰 사이다(통쾌한 반격이나 해결)를 넣는다 (S-6).")
    due = [t for t in last.get("open_threads") or [] if isinstance(t.get("due"), int) and t["due"] <= number]
    for t in due:
        when = "이번 회차" if t["due"] == number else f"{t['due']}화(이미 지남)"
        out.append(f"떡밥 '{t['name']}'은(는) {when}에 회수하기로 했어요. 이번에 회수하거나, 미루면 새 회수 화와 이유를 설계표에 적는다 (W-3).")
    arc_start = ((number - 1) // 10) * 10 + 1
    in_arc = [r for r in rows if r["number"] >= arc_start]
    if number % 10 == 0 and not any(r["entry"].get("big_event") for r in in_arc):
        out.append(f"{arc_start}~{number}화 아크에 아직 큰 사건이 없어요. 이번 회차에 판을 바꾸는 큰 사건을 둔다 (S-9).")
    return out


def render_ledger(rows: list[dict[str, Any]], recent: int = 10) -> str:
    """다음 회차 에이전트가 읽을 장부 글. 길이가 회차 수에 비례해 늘지 않게 최근 회차만 자세히 적어요."""
    if not rows:
        return ""
    last = rows[-1]["entry"]
    out = [f"### 1~{rows[-1]['number']}화 줄거리", last.get("story_so_far") or "(없음)", "", f"### 최근 회차 (최근 {min(recent, len(rows))}화)"]
    for r in rows[-recent:]:
        e = r["entry"]
        tag = f"절단 {e.get('cut') or '?'}, {e.get('flow') or '보통'}" + (", 큰 사건" if e.get("big_event") else "")
        out.append(f"- {r['number']}화: {e.get('summary') or ''} ({tag})")
    threads = last.get("open_threads") or []
    if threads:
        out += ["", "### 열린 떡밥 (아직 회수 안 함)"]
        for t in threads:
            when = []
            if t.get("planted"):
                when.append(f"{t['planted']}화에 심음")
            if t.get("due"):
                when.append(f"{t['due']}화 회수 예정")
            out.append(f"- {t.get('name', '')}" + (f" ({', '.join(when)})" if when else "") + (f": {t['note']}" if t.get("note") else ""))
    rel = last.get("relations") or []
    if rel:
        out += ["", "### 호칭·관계 (지금)"]
        out += [f"- {x.get('a', '')} → {x.get('b', '')}: '{x.get('call', '')}', {x.get('speech', '')}, {x.get('state', '')}" for x in rel]
    chars = last.get("characters") or []
    if chars:
        out += ["", "### 인물 상태 (지금)"]
        out += [f"- {c.get('name', '')}: {c.get('state', '')}" for c in chars]
    facts = last.get("facts") or []
    if facts:
        out += ["", "### 확정된 사실 (어기면 안 됨)"]
        out += [f"- {f}" for f in facts]
    return "\n".join(out)


_RANGE = re.compile(r"범위\s*[:：]\s*(\d+)\s*[~～\-–]\s*(\d+)\s*화")


def part_range(text: str) -> tuple[int, int] | None:
    """②+ 다음 부 설계 첫머리의 '범위: 31~60화'를 읽어요"""
    m = _RANGE.search(text[:2000] if text else "")
    if not m:
        return None
    a, b = int(m.group(1)), int(m.group(2))
    return (a, b) if 0 < a <= b else None

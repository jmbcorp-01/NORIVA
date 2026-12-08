"""글 단계(①②③⑤⑥) 스스로 점검하고 고쳐 쓰기.

초안을 쓴 뒤, 이 단계에 들어간 지침 규칙마다 지켰는지 점검표를 만들어요.
주요(major) 규칙을 어긴 게 있으면 걸린 규칙만 알려 주고 한 번 고쳐 쓴 뒤 다시 점검해요.
대표는 카드에서 규칙별 통과/미통과를 보고, 빨간 줄부터 읽으면 돼요.
"""

from __future__ import annotations

from typing import Any

from .author import AUTHOR_RULE_CODE, author_of, author_rule, voice_for
from .genre import genre_rule
from .llm import TruncatedError
from .visual import _arr, _obj, _report
from .voice import stage_rules as voice_rules

_STR = {"type": "string"}

CHECK_SCHEMA = _obj(
    {
        "items": _arr(
            _obj(
                {
                    "code": _STR,
                    "ok": {"type": "boolean"},
                    "severity": {"type": "string", "enum": ["major", "minor"]},
                    "note": _STR,
                }
            )
        ),
        "summary": _STR,
    }
)

# 흐름 점수 (대표 요청 2026-12-06): ⑤ 회차 플롯·⑥ 집필이 앞 회차와 전체 이야기 속에서 얼마나 잘 흘러가는지 100점으로.
# 지침 점검과 같은 호출에서 매겨서 비용이 거의 늘지 않아요. 참고용이고, 점수로 막거나 다시 쓰지 않아요.
FLOW_STAGES = {"plot", "manuscript"}
FLOW_ITEMS = [
    ("connect", "앞 회차 연결", 25, "지난 회 절단 장면에서 자연스럽게 이어지는가, 인물의 위치·상태·시간이 앞 회차와 맞는가"),
    ("progress", "전체 스토리 진행", 25, "결말 설계와 이번 부 목표를 향해 실제로 한 걸음 나아가는가, 이번 회차 한 줄 요약을 해내는가, 제자리걸음이 아닌가"),
    ("consistency", "설정 일관성", 20, "줄거리 장부·설정 장부의 사실, 호칭·존댓말, 열린 떡밥, 인물 설정과 어긋나지 않는가"),
    ("fun", "재미 장치", 20, "첫머리 훅, 절단, 고구마·사이다 균형, 떡밥 심기·회수가 살아 있는가"),
    ("fresh", "반복 없음", 10, "앞 회차와 같은 장면, 같은 갈등 구조, 같은 대사를 되풀이하지 않는가"),
]
FLOW_SCHEMA = _obj(
    {
        "items": _arr(_obj({"key": {"type": "string", "enum": [k for k, *_ in FLOW_ITEMS]}, "score": {"type": "integer"}, "note": _STR})),
        "fixes": _arr(_STR),
        "summary": _STR,
    }
)
FLOW_TASK = """
## 흐름 점수 (flow)도 함께 매겨라
아래 '승인된 앞 단계'(스토리의 결말 설계, 부 설계, 줄거리 장부, 이전 회차)를 기준으로, 이 결과물이 앞 회차와 전체 이야기 속에서 얼마나 잘 흘러가는지 냉정하게 채점한다.
항목마다 정수 점수와 근거 한 문장(note). 앞 회차나 장부가 없으면 있는 자료로만 판단하고 note에 그렇게 적는다.
{items}
- fixes: 흐름 점수를 올리려면 고칠 점, 중요한 것부터 많아야 3개 (구체적으로: 어느 장면을 어떻게)
- summary: 대표에게 보여줄 한 문장
평균 수준의 연재 회차는 70점 안팎이다. 문제가 없다고 만점을 주지 말고, 상위 연재작과 비교해서 매긴다.
"""

CHECK_TASK = """# 과제: 결과물 지침 점검

아래 결과물이 시스템 프롬프트의 지침 규칙을 지켰는지 규칙 코드별로 점검하라.
- 이 결과물에 해당하는 규칙만 적는다(다른 단계용 규칙은 뺀다). 많아야 25개, 중요한 규칙부터.
- ok: 지켰으면 true. note: 근거를 한 문장으로(어긴 경우 어디가 어떻게, 지킨 경우 짧게).
- severity: 어기면 작품 품질에 큰 영향이 있으면 major, 아니면 minor.
- 금지 표현 목록에 있는 말이 쓰였으면 해당 규칙 코드나 'BANNED'로 적는다.
- summary: 대표에게 보여줄 한 문장.

{extra}
## 결과물
{draft}
"""

# 단계마다 지침과 별도로 늘 점검하는 이야기 연결 규칙. 콘티가 대본을 놓치거나 컷끼리 끊기면 작화에서 돈을 써도 이야기가 이어지지 않아요.
STAGE_RULES = {
    "storyboard": [
        ("SB-1", "승인된 대본(아래 '승인된 앞 단계')의 모든 사건과 대사가 빠지거나 바뀌지 않고 같은 순서로 콘티에 들어 있다. 어기면 빠진 대사를 note에 적는다."),
        ("SB-2", "장면마다 연속성표(장소 배치, 시간·광원, 인물 위치와 화면 방향, 옷·머리·소품, 상태가 바뀌는 소품)가 있고, 컷이 그것과 모순되지 않는다."),
        ("SB-3", "마주 보는 인물의 좌우가 장면 안에서 바뀌지 않고(180도 규칙), 원인 컷 없이 결과 컷만 나오지 않으며, 컷마다 앞 컷에서 이어지는 것이 적혀 있다."),
    ],
    "manuscript": [
        ("NV-1", "승인된 회차 플롯(아래 '승인된 앞 단계')의 장면과 사건이 빠지거나 순서가 바뀌지 않고 본문에 들어 있고, 플롯의 절단으로 끝난다."),
        ("NV-2", "지난 회 끝부분, 인물 설정, 설정 장부, 줄거리 장부(인물 상태, 호칭·관계, 확정된 사실)와 모순되는 사실(이름, 호칭, 존댓말, 나이, 시간 순서, 세계 규칙)이 없다."),
        ("NV-3", "컷 번호, 말풍선, 그림 지시, 작가 메모 같은 본문이 아닌 글이 섞여 있지 않다."),
    ],
    "plot": [
        ("PL-1", "이전 회차 요약·줄거리 장부(열린 떡밥, 호칭·관계, 인물 상태, 확정된 사실)·떡밥 장부·인물 설정과 모순되는 사실이 없다."),
        ("PL-2", "장면마다 장소와 시간이 분명하고, 장면이 바뀔 때 독자가 어디로 왔는지 알 수 있다."),
        ("PL-3", "승인된 스토리의 결말 설계와 이번 부 설계(있으면)의 방향을 따른다. 결말에 필요한 인물·사건을 없애거나 뒤집지 않고, 이번 회차의 한 줄 요약에서 벗어나지 않는다."),
    ],
    # 결말 설계 (W-1~W-3): 실제 연재 작가처럼 끝을 먼저 정해야 마지막 화까지 이어져요
    "story": [
        ("ST-1", "결말 설계가 있다: 총 화수, 부 구성(부마다 화 범위·목표·전환점), 결말 장면, 주요 인물마다 시작 → 끝 감정선."),
        ("ST-2", "1부의 회차별 한 줄 요약이 1부 마지막 화까지 빠짐없이 있고, 떡밥 장부의 모든 떡밥에 심는 화와 총 화수 안의 회수 화가 있다."),
    ],
    # ②+ 다음 부 설계 (W-5)
    "part": [
        ("PT-1", "첫 줄이 '범위: N~M화'이고, N은 이미 설계된 마지막 화(스토리의 1부 또는 앞서 승인한 부 설계)의 다음 화다."),
        ("PT-2", "범위의 모든 화에 회차별 한 줄 요약과 절단 유형이 있고, 같은 절단 유형이 3화 연속되지 않으며, 10화마다 큰 사건이 있다."),
        ("PT-3", "줄거리 장부의 열린 떡밥 중 이번 부에 회수 예정인 것이 모두 회차에 배치돼 있고, 결말 설계의 이번 부 목표·전환점과 결말 방향을 따른다."),
    ],
}

# 줄거리 장부에서 계산한 이번 회차의 약속이 있을 때만 붙이는 규칙 (story_ledger.ledger_musts)
LEDGER_RULE = ("PL-4", "과제의 '이번 회차에 꼭 지킬 것'(절단 유형, 고구마·사이다, 회수할 떡밥, 큰 사건)을 모두 지켰다. 떡밥을 미뤘다면 새 회수 화와 이유가 설계표에 있다.")

# 장르 분위기(GN-1)를 늘 점검하는 글 단계. 화풍·콘티는 그림 연출이라 장르 작화 지침이 따로 있어요
GENRE_STAGES = {"concept", "story", "part", "characters", "plot", "manuscript"}

REVISE_NOTE = """

## 직전 초안
{draft}

## 지침 점검에서 걸린 규칙 (이것만 고쳐라)
{failed}

위 초안을 바탕으로 걸린 규칙을 모두 고친 완성본 전체를 다시 써라. 걸리지 않은 부분과 승인된 앞 단계의 내용은 바꾸지 마라."""


def rules_for(stage: str, ctx: dict[str, Any]) -> list[tuple[str, str]]:
    """늘 점검하는 규칙: 이야기 연결 규칙 + 장르 분위기 + 작품 문체 프로필의 난이도·말투 규칙"""
    series = ctx.get("series") or {}
    fmt = "novel" if series.get("format") == "novel" else "webtoon"
    genre = genre_rule(series) if stage in GENRE_STAGES else []
    ledger = [LEDGER_RULE] if stage == "plot" and ctx.get("ledger_musts") else []
    author = author_rule(author_of(series), stage)
    return list(STAGE_RULES.get(stage, [])) + ledger + genre + voice_rules(voice_for(series), stage, fmt) + author


def _extra(stage: str, ctx: dict[str, Any]) -> str:
    rules = rules_for(stage, ctx)
    if not rules:
        return ""
    out = ["", "## 이 단계에서 늘 점검하는 규칙 (모두 major, 반드시 items에 넣는다)"] + [f"- {c} {t}" for c, t in rules]
    # 앞 단계와 대조하는 규칙이 있을 때만 앞 단계를 붙여요 (장르 규칙만 있으면 결과물만 봐도 돼서 점검 비용을 늘리지 않아요)
    # 결과물만 보고 판단하는 규칙(장르 분위기, 결말 설계가 있는지)만 있으면 앞 단계를 붙이지 않아요
    self_codes = {c for c, _ in genre_rule(ctx.get("series"))} | {c for c, _ in STAGE_RULES["story"]} | {AUTHOR_RULE_CODE}
    if any(c not in self_codes for c, _ in rules):
        for label, text in ctx.get("inputs") or []:
            out += ["", f"## 승인된 앞 단계: {label}", text]
        if ctx.get("ledger_musts"):
            out += ["", "## 이번 회차에 꼭 지킬 것 (줄거리 장부에서)"] + [f"- {m}" for m in ctx["ledger_musts"]]
    return "\n".join(out) + "\n"


def _flow_extra() -> str:
    return FLOW_TASK.format(items="\n".join(f"- {key} {label} ({mx}점): {what}" for key, label, mx, what in FLOW_ITEMS))


def clean_flow(raw: Any) -> dict[str, Any] | None:
    """모델이 준 흐름 점수를 항목 순서·만점에 맞춰 다듬고 합계를 코드로 계산해요."""
    if not isinstance(raw, dict):
        return None
    got = {i.get("key"): i for i in raw.get("items") or [] if isinstance(i, dict)}
    items = []
    for key, label, mx, _ in FLOW_ITEMS:
        i = got.get(key) or {}
        try:
            score = int(i.get("score"))
        except (TypeError, ValueError):
            return None
        items.append({"key": key, "label": label, "max": mx, "score": max(0, min(mx, score)), "note": str(i.get("note") or "")})
    return {
        "total": sum(i["score"] for i in items),
        "items": items,
        "fixes": [str(f) for f in raw.get("fixes") or []][:3],
        "summary": str(raw.get("summary") or ""),
    }


def _check(llm: Any, system: str, draft: str, stage: str = "", ctx: dict[str, Any] | None = None) -> tuple[dict[str, Any], dict[str, Any]]:
    flow = stage in FLOW_STAGES
    extra = _extra(stage, ctx or {})
    if flow:
        extra += _flow_extra()
    task = CHECK_TASK.format(draft=draft, extra=extra)
    schema = {**CHECK_SCHEMA, "properties": {**CHECK_SCHEMA["properties"], "flow": FLOW_SCHEMA}} if flow else CHECK_SCHEMA
    if flow:
        schema["required"] = [*CHECK_SCHEMA.get("required", []), "flow"]
    r = llm.json(system, task, schema, effort="medium", max_tokens=14000 if flow else 12000)
    data = r.data
    # 이야기 연결 규칙은 지침에 없어도 늘 주요(major)로 봐요
    codes = {c for c, _ in rules_for(stage, ctx or {})}
    for i in data.get("items") or []:
        if i.get("code") in codes:
            i["severity"] = "major"
    return data, r.result.cost_entry()


def write_checked(stage: str, ctx: dict[str, Any], writer: Any, system: str, task: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """초안 → 점검 → (주요 규칙 위반이 있으면) 한 번 고쳐 쓰기 → 다시 점검."""
    costs: list[dict[str, Any]] = []
    r = writer.write(system, task)
    costs.append(r.cost_entry())
    draft = r.text
    body: dict[str, Any] = {"markdown": draft, "stage": stage}
    if not hasattr(writer, "json") or not (ctx.get("guidelines") or rules_for(stage, ctx)):
        return body, costs

    _report(ctx, "지침으로 스스로 점검 중")
    check, cost = _check(writer, system, draft, stage, ctx)
    costs.append(cost)
    failed = [i for i in check["items"] if not i["ok"] and i["severity"] == "major"]
    first_failed = [i["code"] for i in failed]
    revised = False
    if failed:
        _report(ctx, f"걸린 규칙 {len(failed)}개 고쳐 쓰는 중")
        lines = "\n".join(f"- {i['code']}: {i['note']}" for i in failed)
        try:
            r2 = writer.write(system, task + REVISE_NOTE.format(draft=draft, failed=lines))
        except TruncatedError as e:
            # 고쳐 쓰기가 비면 첫 초안을 그대로 써요 (쓴 비용은 장부에 남겨요)
            r2 = None
            if e.result is not None:
                costs.append(e.result.cost_entry())
        if r2 is not None:
            costs.append(r2.cost_entry())
        if r2 is not None and r2.text.strip():
            draft = r2.text
            revised = True
            check, cost = _check(writer, system, draft, stage, ctx)
            costs.append(cost)
    body["markdown"] = draft
    if stage in FLOW_STAGES:
        f = clean_flow(check.get("flow"))
        if f:
            body["flow"] = f
    body["checks"] = {
        "items": check["items"],
        "summary": check.get("summary", ""),
        "revised": revised,
        "first_failed": first_failed,
    }
    return body, costs

"""Claude 호출. 긴 지침은 시스템 프롬프트에 두고 캐시해서, 같은 작품을 여러 번 돌릴 때 비용을 줄여요."""

from __future__ import annotations

import base64
import json
from dataclasses import dataclass, field
from typing import Any

import anthropic

from . import ledger

# 달러 / 100만 토큰 (claude-opus-5-5 기준, 2026-11)
PRICES = {
    "claude-opus-5-5": {"input": 4.00, "output": 20.00, "cache_read": 0.20, "cache_write": 5.00},
    # 작화 컷 목록·검사 시험용 (Opus 5.5의 두 배)
    "claude-fable-5-2": {"input": 8.00, "output": 40.00, "cache_read": 0.20, "cache_write": 10.00},
}


@dataclass
class LLMResult:
    text: str
    model: str
    usage: dict[str, int]
    cost_usd: float
    recorded: bool = field(default=False, init=False, repr=False, compare=False)
    # 길이 한도(max_tokens)에서 끊긴 결과인지
    truncated: bool = field(default=False, init=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        # Claude 한 번 값이 나간 순간 장부에 적어요 (CLAUDE.md 1-3)
        self.recorded = ledger.record(self._entry())

    def _entry(self) -> dict[str, Any]:
        return {"provider": "anthropic", "model": self.model, "units": self.usage, "cost_usd": self.cost_usd}

    def cost_entry(self) -> dict[str, Any]:
        return {**self._entry(), "recorded": self.recorded}


@dataclass
class JSONResult:
    data: dict[str, Any]
    result: LLMResult


@dataclass
class ResearchResult:
    """웹 검색으로 조사한 글과 근거 링크."""

    text: str
    links: list[dict[str, str]]
    searches: int
    results: list[LLMResult]

    def cost_entries(self) -> list[dict[str, Any]]:
        entries = [r.cost_entry() for r in self.results]
        if self.searches:
            entries.append(
                {
                    "provider": "anthropic",
                    "model": "web_search",
                    "units": {"searches": self.searches},
                    "cost_usd": round(self.searches * WEB_SEARCH_PRICE, 4),
                }
            )
        return entries


# 웹 검색 1회 요금 (1,000회에 10달러)
WEB_SEARCH_PRICE = 0.01


class RefusedError(Exception):
    pass


def cost_of(model: str, usage: dict[str, int]) -> float:
    p = PRICES.get(model) or PRICES["claude-opus-5-5"]
    return round(
        (
            usage.get("input_tokens", 0) * p["input"]
            + usage.get("output_tokens", 0) * p["output"]
            + usage.get("cache_read_input_tokens", 0) * p["cache_read"]
            + usage.get("cache_creation_input_tokens", 0) * p["cache_write"]
        )
        / 1_000_000,
        4,
    )


class TextModel:
    def __init__(self, model: str, effort: str, client: anthropic.Anthropic | None = None):
        self.model = model
        self.effort = effort
        self.client = client or anthropic.Anthropic()

    def write(self, system: str, task: str) -> LLMResult:
        """긴 글(스토리, 본문)을 받아요. 길이 한도에 걸리면 알아서 한도를 올리거나 이어 써요.

        - 생각만 하다 한도에 걸려 글이 비었으면: 한도를 최대(128K)로 올려 한 번 더 받아요.
        - 글을 쓰다 끊겼으면: 끊긴 곳부터 이어 쓰게 해서 붙여요 (최대 WRITE_CONTINUES번).
        - 그래도 글이 비면 안내 한 줄만 돌려주지 않고 멈춰요. 빈 결과를 점검·고쳐 쓰기에 넘기면 돈만 나가요.
        이전 시도들의 비용은 마지막 결과에 합쳐서 돌려줘요 (각 호출은 이미 장부에 적혀 있어요).
        """
        spent: list[LLMResult] = []
        r = self._call(system, [{"type": "text", "text": task}], None, self.effort, WRITE_MAX_TOKENS)
        if r.truncated and not r.text.strip():
            spent.append(r)
            r = self._call(system, [{"type": "text", "text": task}], None, self.effort, MODEL_MAX_TOKENS)
        text = r.text
        continues = 0
        while r.truncated and text.strip() and continues < WRITE_CONTINUES:
            continues += 1
            spent.append(r)
            r = self._call(system, [{"type": "text", "text": task + CONTINUE_NOTE.format(written=text[-CONTINUE_TAIL:])}], None, self.effort, WRITE_MAX_TOKENS)
            text = _join(text, r.text)
        for prev in spent:
            r.usage = {k: r.usage.get(k, 0) + prev.usage.get(k, 0) for k in {*r.usage, *prev.usage}}
            r.cost_usd = round(r.cost_usd + prev.cost_usd, 4)
        if not text.strip():
            raise TruncatedError(
                "글이 길이 한도에 걸려 아무것도 나오지 않았어요. '다시 만들 때 바꿀 점'에 범위를 줄여 적어(예: 회차 요약은 1~30화만) 다시 생성해 주세요.",
                result=r,
            )
        r.text = text
        if r.truncated:
            r.text += TRUNCATED_NOTE
        return r

    def json(
        self,
        system: str,
        task: str,
        schema: dict[str, Any],
        images: list[bytes] | None = None,
        effort: str | None = None,
        max_tokens: int = 32000,
    ) -> JSONResult:
        """정해진 JSON 모양으로 답을 받아요 (작화 컷 목록, 검사 점수, 말풍선 위치처럼 코드가 읽는 결과)."""
        content: list[dict[str, Any]] = [
            {"type": "image", "source": {"type": "base64", "media_type": _media_type(img), "data": base64.standard_b64encode(img).decode()}}
            for img in images or []
        ]
        content.append({"type": "text", "text": task})
        try:
            r = self._call(system, content, schema, effort or self.effort, max_tokens)
        except TruncatedError as e:
            # 생각(adaptive thinking)이 길어지면 한도에 닿을 수 있어요. 한도를 넉넉히 올려 한 번 더 받아요.
            bigger = max(max_tokens * 3, 32000)
            if max_tokens >= JSON_MAX_TOKENS or e.result is None:
                raise
            r = self._call(system, content, schema, effort or self.effort, min(bigger, JSON_MAX_TOKENS))
            r.usage = {k: r.usage.get(k, 0) + e.result.usage.get(k, 0) for k in {*r.usage, *e.result.usage}}
            r.cost_usd += e.result.cost_usd
        try:
            data = json.loads(r.text)
        except json.JSONDecodeError as e:
            raise TruncatedError(f"JSON 결과가 잘렸거나 깨졌어요: {e}") from e
        return JSONResult(data=data, result=r)

    def research(self, system: str, task: str, max_searches: int = 15, max_rounds: int = 6) -> ResearchResult:
        """웹 검색을 켜고 조사 글을 받아요. 인용한 페이지 주소를 모아 근거 링크로 돌려줘요.

        서버 쪽 검색이 길어지면 pause_turn으로 멈추는데, 받은 내용을 그대로 붙여 다시 보내면 이어서 해요.
        """
        messages: list[dict[str, Any]] = [{"role": "user", "content": task}]
        results: list[LLMResult] = []
        texts: list[str] = []
        links: dict[str, str] = {}
        searches = 0
        for _ in range(max_rounds):
            with self.client.beta.messages.stream(
                model=self.model,
                max_tokens=32000,
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
                thinking={"type": "adaptive"},
                output_config={"effort": self.effort},
                system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
                tools=[{"type": "web_search_20260209", "name": "web_search", "max_uses": max_searches}],
                messages=messages,
            ) as stream:
                msg = stream.get_final_message()
            if msg.stop_reason == "refusal":
                raise RefusedError("모델이 조사 요청을 거절했어요. 조사 방향을 바꿔 다시 실행해 주세요.")
            usage = _usage(msg.usage)
            results.append(LLMResult(text="", model=msg.model, usage=usage, cost_usd=cost_of(self.model, usage)))
            stu = getattr(msg.usage, "server_tool_use", None)
            searches += (getattr(stu, "web_search_requests", 0) or 0) if stu else 0
            for b in msg.content:
                if b.type != "text":
                    continue
                texts.append(b.text)
                for c in getattr(b, "citations", None) or []:
                    url = getattr(c, "url", None)
                    if url and url not in links:
                        links[url] = getattr(c, "title", None) or url
            if msg.stop_reason != "pause_turn":
                break
            # 멈춘 지점까지 받은 내용을 assistant 차례에 이어 붙여 다시 보내요 (계속하라는 말은 덧붙이지 않아요)
            kept = [b for b in msg.content if b.type != "fallback"]
            if messages[-1]["role"] == "assistant":
                messages[-1] = {"role": "assistant", "content": [*messages[-1]["content"], *kept]}
            else:
                messages.append({"role": "assistant", "content": kept})
        text = "".join(texts).strip()
        if not text:
            raise TruncatedError("조사 결과가 비어 있어요. 다시 실행해 주세요.")
        return ResearchResult(
            text=text,
            links=[{"title": t, "url": u} for u, t in links.items()],
            searches=searches,
            results=results,
        )

    def _call(
        self, system: str, content: list[dict[str, Any]], schema: dict[str, Any] | None, effort: str, max_tokens: int
    ) -> LLMResult:
        # 긴 출력(대본, 콘티)이 많아서 스트리밍으로 받고 마지막 메시지만 써요.
        # 정책상 거절되면 서버가 다른 모델로 이어서 처리하도록 fallbacks를 켜 둬요.
        output_config: dict[str, Any] = {"effort": effort}
        if schema is not None:
            output_config["format"] = {"type": "json_schema", "schema": schema}
        with self.client.beta.messages.stream(
            model=self.model,
            max_tokens=max_tokens,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            thinking={"type": "adaptive"},
            output_config=output_config,
            system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
            messages=[{"role": "user", "content": content}],
        ) as stream:
            msg = stream.get_final_message()

        if msg.stop_reason == "refusal":
            raise RefusedError("모델이 이 요청을 거절했어요. 지시나 소재 표현을 바꿔 다시 생성해 주세요.")
        text = "".join(b.text for b in msg.content if b.type == "text").strip()
        usage = _usage(msg.usage)
        result = LLMResult(text=text, model=msg.model, usage=usage, cost_usd=cost_of(self.model, usage))
        if msg.stop_reason == "max_tokens":
            result.truncated = True
            if schema is not None:
                raise TruncatedError("결과가 길이 한도에서 잘렸어요. 범위를 나눠서 다시 생성해 주세요.", result=result)
        return result


JSON_MAX_TOKENS = 64000
# 글 쓰기 한 번의 한도. 생각(adaptive thinking)과 글이 이 안에서 같이 나와요.
WRITE_MAX_TOKENS = 64000
# 모델이 한 번에 낼 수 있는 최대 (claude-opus-5-5: 128K)
MODEL_MAX_TOKENS = 128000
# 끊긴 글을 이어 쓰는 최대 횟수
WRITE_CONTINUES = 2
# 이어 쓸 때 보여 주는 앞부분 끝 글자 수
CONTINUE_TAIL = 6000
TRUNCATED_NOTE = "\n\n> (출력이 길이 한도에서 잘렸어요. 범위를 나눠 다시 생성해 주세요.)"

CONTINUE_NOTE = """

## 이어 쓰기
앞선 응답이 길이 한도에서 끊겼다. 아래는 이미 쓴 글의 마지막 부분이다.
끊긴 바로 다음 글자부터 이어서 끝까지 써라. 이미 쓴 내용을 다시 쓰거나 요약하지 말고, 인사말이나 설명도 붙이지 마라.

<이미_쓴_글_끝부분>
{written}
</이미_쓴_글_끝부분>"""


def _join(head: str, tail: str) -> str:
    """이어 쓴 글을 붙여요. 모델이 앞 글의 마지막 줄을 다시 쓰면 겹친 부분을 빼요."""
    tail = tail.lstrip("\n")
    for n in range(min(len(head), len(tail), 400), 20, -1):
        if head.endswith(tail[:n]):
            return head + tail[n:]
    if head.endswith("\n") or tail.startswith(("#", "-", "|", "*")):
        return head.rstrip("\n") + "\n" + tail
    return head + tail


class TruncatedError(Exception):
    def __init__(self, message: str, result: LLMResult | None = None):
        super().__init__(message)
        self.result = result


def _usage(u: Any) -> dict[str, int]:
    return {
        "input_tokens": u.input_tokens or 0,
        "output_tokens": u.output_tokens or 0,
        "cache_read_input_tokens": getattr(u, "cache_read_input_tokens", 0) or 0,
        "cache_creation_input_tokens": getattr(u, "cache_creation_input_tokens", 0) or 0,
    }


def _media_type(data: bytes) -> str:
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return "image/png"

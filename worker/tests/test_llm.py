"""글 쓰기(TextModel.write)가 길이 한도에 걸렸을 때: 한도 올리기, 이어 쓰기, 빈 결과면 멈추기."""

from types import SimpleNamespace as NS

import pytest

from noriva_worker.llm import MODEL_MAX_TOKENS, WRITE_MAX_TOKENS, TextModel, TruncatedError
from noriva_worker.textcheck import write_checked


def _msg(text: str, stop: str = "end_turn", out: int = 1000):
    blocks = [NS(type="thinking", thinking="")] + ([NS(type="text", text=text)] if text else [])
    usage = NS(input_tokens=100, output_tokens=out, cache_read_input_tokens=0, cache_creation_input_tokens=0)
    return NS(stop_reason=stop, content=blocks, usage=usage, model="claude-opus-5-5")


class FakeClient:
    def __init__(self, replies):
        self.replies = list(replies)
        self.calls: list[dict] = []
        self.beta = NS(messages=NS(stream=self._stream))

    def _stream(self, **kw):
        self.calls.append(kw)
        msg = self.replies.pop(0)

        class _S:
            def __enter__(s):
                return NS(get_final_message=lambda: msg)

            def __exit__(s, *a):
                return False

        return _S()


def _model(replies):
    c = FakeClient(replies)
    return TextModel("claude-opus-5-5", "high", client=c), c


def test_write_normal_one_call():
    m, c = _model([_msg("시놉시스")])
    r = m.write("sys", "task")
    assert r.text == "시놉시스" and not r.truncated
    assert len(c.calls) == 1 and c.calls[0]["max_tokens"] == WRITE_MAX_TOKENS


def test_write_thinking_ate_budget_retries_with_max():
    # 생각만 하다 한도에 걸려 글이 비면 한도를 최대로 올려 한 번 더
    m, c = _model([_msg("", "max_tokens", out=64000), _msg("스토리 전체", out=50000)])
    r = m.write("sys", "task")
    assert r.text == "스토리 전체"
    assert [k["max_tokens"] for k in c.calls] == [WRITE_MAX_TOKENS, MODEL_MAX_TOKENS]
    # 두 번의 비용이 합쳐져요
    assert r.usage["output_tokens"] == 114000


def test_write_continues_cut_text():
    line2 = "2화: 주인공이 바람의 여신 영등할망을 처음 만난다"
    m, c = _model([_msg("1화: 시작\n" + line2, "max_tokens"), _msg(line2 + "\n3화: 결말")])
    r = m.write("sys", "task")
    # 모델이 마지막 줄을 다시 써도 겹친 부분은 한 번만 남아요
    assert r.text == "1화: 시작\n" + line2 + "\n3화: 결말"
    assert "이어 쓰기" in c.calls[1]["messages"][0]["content"][0]["text"]
    assert not r.truncated


def test_write_still_cut_after_continues_keeps_text_with_note():
    m, c = _model([_msg("가", "max_tokens"), _msg("나", "max_tokens"), _msg("다", "max_tokens")])
    r = m.write("sys", "task")
    assert r.text.startswith("가나다") and "길이 한도" in r.text
    assert len(c.calls) == 3


def test_write_empty_twice_stops_without_note_only_result():
    m, c = _model([_msg("", "max_tokens"), _msg("", "max_tokens")])
    with pytest.raises(TruncatedError) as e:
        m.write("sys", "task")
    assert e.value.result is not None and e.value.result.usage["output_tokens"] == 2000
    assert len(c.calls) == 2


def test_write_checked_empty_draft_does_not_pay_for_check():
    # 빈 초안이면 점검·고쳐 쓰기(돈 드는 호출)를 하지 않고 멈춰요
    m, c = _model([_msg("", "max_tokens"), _msg("", "max_tokens")])
    with pytest.raises(TruncatedError):
        write_checked("story", {"guidelines": [{"body": "x"}], "series": {}}, m, "sys", "task")
    assert len(c.calls) == 2

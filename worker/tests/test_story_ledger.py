"""줄거리 장부와 결말까지 이어지게 하는 장치 (docs/02 8장).

비용 규칙(CLAUDE.md 1-1, 1-2, 1-7): 회차마다 정리하자마자 저장하고, 끊긴 뒤 다시 돌리면 정리한 회차는 다시 부르지 않아요.
"""

import os
import re
import uuid

import anthropic
import httpx
import psycopg
import pytest
from psycopg.types.json import Jsonb

from noriva_worker.config import Config
from noriva_worker.handlers import Tools
from noriva_worker.llm import JSONResult, LLMResult
from noriva_worker.main import process
from noriva_worker.prompts import render_task
from noriva_worker.store import Store
from noriva_worker.story_ledger import ledger_musts, part_range, render_ledger, run_ledger
from noriva_worker.textcheck import _extra, rules_for

DB = os.environ.get("TEST_DATABASE_URL", "postgres://postgres@localhost:5432/noriva")


def entry(n, cut="위기", flow="보통", big=False, threads=None):
    return {
        "summary": f"{n}화 요약",
        "story_so_far": f"1~{n}화 줄거리",
        "cut": cut,
        "flow": flow,
        "big_event": big,
        "open_threads": threads or [],
        "relations": [{"a": "하나", "b": "준", "call": "선배", "speech": "존댓말", "state": "경계"}],
        "characters": [{"name": "하나", "state": "왼팔 부상"}],
        "facts": ["하나는 열아홉 살"],
    }


class FakeLedgerModel:
    """회차 번호를 과제에서 읽어 장부 한 줄을 돌려줘요. fail_at 화에서 크레딧 부족을 흉내 내요."""

    def __init__(self, fail_at=None):
        self.numbers = []
        self.fail_at = fail_at

    def json(self, system, task, schema, images=None, effort=None, max_tokens=32000):
        n = int(re.search(r"# 과제: (\d+)화까지", task).group(1))
        if n == self.fail_at:
            req = httpx.Request("POST", "https://api.anthropic.com")
            raise anthropic.APIStatusError("credit balance is too low", response=httpx.Response(400, request=req), body=None)
        self.numbers.append(n)
        r = LLMResult(text="", model="claude-opus-5-5", usage={"input_tokens": 1000, "output_tokens": 200}, cost_usd=0.01)
        return JSONResult(data=entry(n), result=r)


# ── 순수 함수 ──


def rows(*entries):
    return [{"number": i + 1, "entry": e} for i, e in enumerate(entries)]


def test_musts_cut_three_in_a_row_and_goguma():
    m = ledger_musts(rows(entry(1, cut="위기", flow="고구마"), entry(2, cut="위기", flow="고구마")), 3)
    assert any("'위기' 절단" in x and "S-2" in x for x in m)
    assert any("사이다" in x and "S-6" in x for x in m)
    assert ledger_musts(rows(entry(1, cut="위기"), entry(2, cut="폭로")), 3) == []


def test_musts_due_thread_and_big_event_every_ten():
    t = [{"name": "붉은 실", "planted": 2, "due": 5}, {"name": "먼 떡밥", "planted": 1, "due": 40}]
    m = ledger_musts(rows(*[entry(i + 1, cut=["위기", "폭로", "대사"][i % 3], threads=t) for i in range(4)]), 5)
    assert any("붉은 실" in x and "이번 회차" in x for x in m)
    assert not any("먼 떡밥" in x for x in m)
    nine = rows(*[entry(i + 1, cut=["위기", "폭로", "대사"][i % 3]) for i in range(9)])
    assert any("큰 사건" in x for x in ledger_musts(nine, 10))
    nine[4]["entry"]["big_event"] = True
    assert not any("큰 사건" in x for x in ledger_musts(nine, 10))


def test_render_ledger_stays_short_for_long_series():
    long = rows(*[entry(i + 1) for i in range(120)])
    text = render_ledger(long)
    assert "1~120화 줄거리" in text and "120화: 120화 요약" in text
    assert "100화: " not in text  # 최근 10화만 자세히
    assert "선배" in text and "왼팔 부상" in text and "열아홉" in text


def test_part_range():
    assert part_range("범위: 31~60화\n## 2부") == (31, 60)
    assert part_range("# 2부\n범위 : 61 - 90 화") == (61, 90)
    assert part_range("범위가 없음") is None


def test_ending_rules_checked():
    series = {"format": "novel", "genre": "사극 로맨스", "brief": {}}
    assert {"ST-1", "ST-2"} <= {c for c, _ in rules_for("story", {"series": series})}
    assert {"PT-1", "PT-2", "PT-3"} <= {c for c, _ in rules_for("part", {"series": series})}
    plain = {c for c, _ in rules_for("plot", {"series": series})}
    assert "PL-3" in plain and "PL-4" not in plain
    musts = {"series": series, "ledger_musts": ["떡밥 '붉은 실' 회수"], "inputs": []}
    assert "PL-4" in {c for c, _ in rules_for("plot", musts)}
    assert "붉은 실" in _extra("plot", musts)


# ── 이어서 정리하기 (CLAUDE.md 1-1) ──


def eps(n, keys=None):
    return [{"number": i + 1, "episode_id": f"e{i + 1}", "plot_artifact_id": f"p{i + 1}", "plot_id": (keys or {}).get(i + 1, f"k{i + 1}"), "plot": f"{i + 1}화 대본", "saved": None} for i in range(n)]


def test_run_ledger_skips_saved_and_rebuilds_after_change():
    saved = {}
    model = FakeLedgerModel()
    ctx = {"story": "결말", "episodes": eps(3)}
    run_ledger(ctx, model, lambda ep, e: saved.__setitem__(ep["number"], (ep["plot_id"], e)))
    assert model.numbers == [1, 2, 3]

    # 다시 돌려도 플롯이 그대로면 부르지 않아요
    again = eps(3)
    for ep in again:
        ep["saved"] = {"plot_id": saved[ep["number"]][0], "entry": saved[ep["number"]][1]}
    model2 = FakeLedgerModel()
    done, costs = run_ledger({"story": "", "episodes": again}, model2, lambda ep, e: None)
    assert done == 0 and costs == [] and model2.numbers == []

    # 2화 플롯이 바뀌면 2화부터 뒤를 모두 다시
    again[1]["plot_id"] = "k2-new"
    model3 = FakeLedgerModel()
    done, _ = run_ledger({"story": "", "episodes": again}, model3, lambda ep, e: None)
    assert model3.numbers == [2, 3] and done == 2


# ── 실제 DB로 (작업 전체 흐름) ──


@pytest.fixture
def store():
    try:
        s = Store(DB)
    except psycopg.OperationalError:
        pytest.skip("로컬 Postgres가 없어요")
    yield s


def make_series(store, plots=3, fmt="novel"):
    c = store.conn
    sid = c.execute(
        "insert into series (slug, title, genre, format, brief) values (%s, '장부 시험', '사극 로맨스', %s, %s) returning id",
        (f"l-{uuid.uuid4().hex[:8]}", fmt, Jsonb({"tone": "", "ageRating": "15"})),
    ).fetchone()["id"]
    c.execute(
        "insert into artifacts (series_id, stage, status, body) values (%s, 'story', 'approved', %s)",
        (sid, Jsonb({"markdown": "## 결말 설계\n총 90화, 3부. 떡밥 '붉은 실'은 4화 회수."})),
    )
    ids = []
    for n in range(1, plots + 2):
        eid = c.execute("insert into episodes (series_id, number) values (%s, %s) returning id", (sid, n)).fetchone()["id"]
        ids.append(eid)
        if n <= plots:
            c.execute(
                "insert into artifacts (series_id, episode_id, stage, status, body) values (%s, %s, 'plot', 'approved', %s)",
                (sid, eid, Jsonb({"markdown": f"{n}화 대본: 하나가 붉은 실을 본다"})),
            )
    return sid, ids


def run_ledger_job(store, sid, model):
    jid = store.conn.execute("insert into jobs (type, series_id) values ('ledger', %s) returning id", (sid,)).fetchone()["id"]
    job = store.claim_by_id(jid, "test")
    process(store, job, Tools(writer=model), Config.from_env())
    return store.conn.execute("select status, error from jobs where id = %s", (jid,)).fetchone()


def test_ledger_job_saves_each_episode_and_resumes_after_credit_error(store):
    sid, ids = make_series(store, plots=3)
    # 2화에서 크레딧이 떨어지면: 1화는 저장, 비용도 장부에, 재시도하지 않고 멈춤
    j = run_ledger_job(store, sid, FakeLedgerModel(fail_at=2))
    assert j["status"] == "failed" and "크레딧" in j["error"]
    saved = store.conn.execute("select number from story_ledger where series_id = %s order by number", (sid,)).fetchall()
    assert [r["number"] for r in saved] == [1]
    cost = store.conn.execute("select count(*) n, sum(cost_usd) s from cost_ledger where series_id = %s", (sid,)).fetchone()
    assert cost["n"] == 1 and float(cost["s"]) == 0.01

    # 다시 돌리면 1화는 건너뛰고 2·3화만
    model = FakeLedgerModel()
    j = run_ledger_job(store, sid, model)
    assert j["status"] == "done" and model.numbers == [2, 3]
    # 한 번 더 돌려도 부르지 않아요
    model = FakeLedgerModel()
    run_ledger_job(store, sid, model)
    assert model.numbers == []


def test_plot_context_reads_ledger_part_and_musts(store):
    sid, ids = make_series(store, plots=3)
    c = store.conn
    run_ledger_job(store, sid, FakeLedgerModel())
    # 3화 장부: 열린 떡밥 '붉은 실' 4화 회수 예정
    c.execute(
        "update story_ledger set entry = entry || %s where series_id = %s and number = 3",
        (Jsonb({"open_threads": [{"name": "붉은 실", "planted": 1, "due": 4}]}), sid),
    )
    c.execute(
        "insert into artifacts (series_id, stage, status, body) values (%s, 'part', 'approved', %s)",
        (sid, Jsonb({"markdown": "범위: 4~30화\n## 1부 후반\n4화: 붉은 실의 주인"})),
    )
    aid = c.execute(
        "insert into artifacts (series_id, episode_id, stage, status) values (%s, %s, 'plot', 'generating') returning id",
        (sid, ids[3]),
    ).fetchone()["id"]
    jid = c.execute("insert into jobs (type, series_id, episode_id, artifact_id) values ('plot', %s, %s, %s) returning id", (sid, ids[3], aid)).fetchone()["id"]
    job = store.claim_by_id(jid, "test")
    ctx = store.context(job)
    labels = [label for label, _ in ctx["inputs"]]
    assert "줄거리 장부 (1~3화)" in labels and "이번 부 설계 (4~30화)" in labels
    assert any("붉은 실" in m for m in ctx["ledger_musts"])
    task = render_task("plot", ctx)
    assert "이번 회차에 꼭 지킬 것" in task and "붉은 실의 주인" in task


def test_ledger_stops_at_missing_episode(store):
    sid, ids = make_series(store, plots=3)
    c = store.conn
    # 2화 플롯이 승인 안 된 상태면 1화까지만 정리해요 (앞 이야기를 모른 채 3화를 정리하지 않아요)
    c.execute("update artifacts set status = 'pending_review' where episode_id = %s", (ids[1],))
    model = FakeLedgerModel()
    run_ledger_job(store, sid, model)
    assert model.numbers == [1]


# ── 흐름 점수 (⑤ 회차 플롯, ⑥ 집필) ──


class FakeFlowWriter:
    def __init__(self, flow=True):
        self.flow = flow
        self.schemas = []
        self.tasks = []

    def write(self, system, task):
        return LLMResult(text="# 2화\n본문", model="claude-opus-5-5", usage={"input_tokens": 10, "output_tokens": 10}, cost_usd=0.001)

    def json(self, system, task, schema, images=None, effort=None, max_tokens=32000):
        self.schemas.append(schema)
        self.tasks.append(task)
        data = {"items": [{"code": "PL-1", "ok": True, "severity": "major", "note": "맞음"}], "summary": "좋아요"}
        if "flow" in schema["properties"]:
            data["flow"] = {
                "items": [
                    {"key": "connect", "score": 30, "note": "만점 넘게 줌"},
                    {"key": "progress", "score": 18, "note": "부 목표로 한 걸음"},
                    {"key": "consistency", "score": 17, "note": "호칭 맞음"},
                    {"key": "fun", "score": 14, "note": "절단 약함"},
                    {"key": "fresh", "score": -3, "note": "음수"},
                ],
                "fixes": ["절단을 폭로로", "a", "b", "c"],
                "summary": "앞 화와 잘 이어져요",
            }
        r = LLMResult(text="", model="claude-opus-5-5", usage={"input_tokens": 10, "output_tokens": 10}, cost_usd=0.001)
        return JSONResult(data=data, result=r)


def test_flow_score_on_plot_and_manuscript_only():
    from noriva_worker.textcheck import write_checked

    series = {"format": "novel", "genre": "사극 로맨스", "brief": {}}
    ctx = {"series": series, "inputs": [("줄거리 장부 (1~1화)", "1화: 하나가 칼을 본다")], "guidelines": []}
    w = FakeFlowWriter()
    body, _ = write_checked("plot", ctx, w, "sys", "task")
    f = body["flow"]
    # 항목은 만점 안으로 자르고 합계는 코드가 계산해요: 25 + 18 + 17 + 14 + 0
    assert [i["score"] for i in f["items"]] == [25, 18, 17, 14, 0] and f["total"] == 74
    assert len(f["fixes"]) == 3 and "앞 회차 연결" in w.tasks[0] and "줄거리 장부" in w.tasks[0]

    w2 = FakeFlowWriter()
    body2, _ = write_checked("story", {"series": series, "inputs": [], "guidelines": []}, w2, "sys", "task")
    assert "flow" not in body2 and "flow" not in w2.schemas[0]["properties"]


def test_romance_and_comic_cut_types_are_kept_and_counted():
    from noriva_worker.story_ledger import clean_entry, ledger_musts

    assert clean_entry({"cut": "설렘"})["cut"] == "설렘"
    assert clean_entry({"cut": "웃음"})["cut"] == "웃음"
    rows = [{"number": n, "entry": {"cut": "설렘"}} for n in (1, 2)]
    assert any("설렘" in m for m in ledger_musts(rows, 3))
    rows = [{"number": n, "entry": {"cut": "기타"}} for n in (1, 2)]
    assert not any("절단" in m for m in ledger_musts(rows, 3))

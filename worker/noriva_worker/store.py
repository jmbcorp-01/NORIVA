"""jobs, artifacts 테이블 읽기·쓰기. 스키마는 web/src/db/schema.ts가 기준이에요."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta, timezone
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from .cover import COVER_COUNT
from .story_ledger import ledger_musts, part_range, render_ledger

STAGE_LABEL_KO = {
    "concept": "기획안",
    "story": "스토리",
    "characters": "인물",
    "research": "고증 자료",
    "style": "화풍",
    "sheets": "인물 시트",
    "plot": "대본",
    "storyboard": "콘티",
    "art": "작화",
    "lettering": "말풍선",
    "review": "검수",
    "manuscript": "집필 원고",
    "copyedit": "퇴고본",
    "translate": "영어판",
}


PROMO_TYPES = ("promo_shots", "promo_render")

# 웹소설 집필·퇴고에 넘기는 지난 회 본문 최대 길이 (한 회는 보통 5~6천 자라 전체가 들어가요)
PREV_EPISODE_MAX = 20000


class Store:
    def __init__(self, url: str, only_types: tuple[str, ...] = (), skip_types: tuple[str, ...] = ()):
        self.conn = psycopg.connect(url, row_factory=dict_row, autocommit=True)
        # 영상 작업은 따로 도는 큰 작업기가 맡아요. 각 작업기는 자기 몫의 작업 종류만 꺼내요
        self.only_types = list(only_types)
        self.skip_types = list(skip_types)

    def _type_filter(self) -> tuple[str, tuple[Any, ...]]:
        sql, args = "", []
        if self.only_types:
            sql += " and type::text = any(%s)"
            args.append(self.only_types)
        if self.skip_types:
            sql += " and not (type::text = any(%s))"
            args.append(self.skip_types)
        return sql, tuple(args)

    # ── 작업 꺼내기 ──

    def has_pending(self) -> bool:
        """대기 중(재시도 예약 포함)이거나 실행 중인 작업이 있는지 봐요. 오래 멈춘 실행 중 작업은 세지 않아요."""
        f, args = self._type_filter()
        row = self.conn.execute(
            f"select 1 from jobs where (status = 'queued' or (status = 'running' and updated_at > now() - interval '2 hours')){f} limit 1", args
        ).fetchone()
        return row is not None

    def reclaim_stale(self, max_attempts: int, minutes: int = 30) -> list[dict[str, Any]]:
        """작업 서버가 꺼져서(메모리 초과, 배포 교체) '실행 중'에 묶인 작업을 되살려요.
        진행 기록이 오래 멈춘 작업만 봐요. 시도 횟수가 남았으면 다시 대기열에, 아니면 실패로 끝내요."""
        rows = self.conn.execute(
            "select * from jobs where status = 'running' and updated_at < now() - %s",
            (timedelta(minutes=minutes),),
        ).fetchall()
        out = []
        for job in rows:
            again = self.fail(job, f"작업 서버가 도중에 멈췄어요 ({minutes}분 넘게 진행 없음). 다시 시작해요.", max_attempts, retryable=True)
            out.append({"id": job["id"], "requeued": again})
        return out

    def claim_next(self, worker_id: str) -> dict[str, Any] | None:
        """대기 중인 작업 하나를 잠그고 실행 중으로 바꿔요 (여러 실행기가 동시에 돌아도 겹치지 않음)."""
        f, args = self._type_filter()
        with self.conn.transaction():
            row = self.conn.execute(
                f"""
                select * from jobs
                where status = 'queued' and run_after <= now(){f}
                order by created_at
                for update skip locked
                limit 1
                """,
                args,
            ).fetchone()
            if not row:
                return None
            return self._mark_running(row["id"], worker_id)

    def claim_by_id(self, job_id: str, worker_id: str) -> dict[str, Any] | None:
        with self.conn.transaction():
            row = self.conn.execute(
                "select * from jobs where id = %s and status = 'queued' for update skip locked", (job_id,)
            ).fetchone()
            if not row:
                return None
            return self._mark_running(row["id"], worker_id)

    def _mark_running(self, job_id: str, worker_id: str) -> dict[str, Any]:
        return self.conn.execute(
            """
            update jobs set status = 'running', attempts = attempts + 1, locked_by = %s,
              started_at = now(), updated_at = now(), progress = null
            where id = %s returning *
            """,
            (worker_id, job_id),
        ).fetchone()

    # ── 진행 상황 ──

    def set_progress(self, job_id: str, step: str, done: int | None = None, total: int | None = None) -> None:
        """화면에 보여 줄 진행 상황을 남겨요. 실패해도 작업은 계속해요."""
        p: dict[str, Any] = {"step": step, "at": datetime.now(timezone.utc).isoformat()}
        if done is not None:
            p["done"] = done
        if total is not None:
            p["total"] = total
        try:
            self.conn.execute("update jobs set progress = %s, updated_at = now() where id = %s and status = 'running'", (Jsonb(p), job_id))
        except Exception:  # noqa: BLE001 - 진행 표시는 부가 기능
            pass

    # ── 결과 기록 ──

    def finish(self, job: dict[str, Any], body: dict[str, Any], costs: list[dict[str, Any]]) -> None:
        with self.conn.transaction():
            if job["artifact_id"]:
                # 만드는 동안 대표가 앞 단계(예: ⑥ 집필)를 직접 고쳤으면, 이 결과는 고치기 전 글로 만든 것이에요.
                # 검토 대기 대신 '낡음'으로 두어 그대로 승인되지 않게 해요 (고친 문장이 빠진 퇴고본이 공개되는 일 방지).
                self.conn.execute(
                    """update artifacts a set
                         status = case when exists (
                           select 1 from decision_ledger d
                           where d.action = 'edit'
                             and d.artifact_id::text in (select jsonb_array_elements_text(a.input_artifact_ids))
                             and d.created_at > coalesce(%s, a.created_at)
                         ) then 'stale' else 'pending_review' end::artifact_status,
                         body = %s, updated_at = now()
                       where a.id = %s and a.status = 'generating'""",
                    (job.get("started_at"), Jsonb(body), job["artifact_id"]),
                )
            self.conn.execute(
                "update jobs set status = 'done', error = null, finished_at = now(), updated_at = now() where id = %s",
                (job["id"],),
            )
            # 호출하자마자 장부에 적은 비용(recorded)은 다시 적지 않아요.
            # 남은 것(예전 이어 그리기 기록 등)만 같은 제공자·모델끼리 한 줄로 합쳐 적어요.
            merged: dict[tuple[str, str], dict[str, Any]] = {}
            for cost in costs:
                if cost.get("recorded"):
                    continue
                m = merged.setdefault((cost["provider"], cost["model"]), {"units": {}, "cost_usd": 0.0, "calls": 0})
                m["calls"] += 1
                m["cost_usd"] += cost["cost_usd"]
                for k, v in cost["units"].items():
                    m["units"][k] = m["units"].get(k, 0) + v
            for (provider, model), m in merged.items():
                self.conn.execute(
                    """insert into cost_ledger (series_id, episode_id, job_id, provider, model, units, cost_usd)
                       values (%s, %s, %s, %s, %s, %s, %s)""",
                    (job["series_id"], job["episode_id"], job["id"], provider, model, Jsonb({**m["units"], "calls": m["calls"]}), round(m["cost_usd"], 4)),
                )

    def record_cost(self, job: dict[str, Any], cost: dict[str, Any]) -> None:
        """유료 호출 한 번의 비용을 바로 장부에 적어요. 작업이 실패해도 남아요."""
        self.conn.execute(
            """insert into cost_ledger (series_id, episode_id, job_id, provider, model, units, cost_usd)
               values (%s, %s, %s, %s, %s, %s, %s)""",
            (job["series_id"], job["episode_id"], job["id"], cost["provider"], cost["model"], Jsonb({**cost["units"], "calls": 1}), round(cost["cost_usd"], 4)),
        )

    def fail(self, job: dict[str, Any], error: str, max_attempts: int, retryable: bool, partial: dict[str, Any] | None = None) -> bool:
        """다시 시도할 수 있으면 대기열로 돌려보내고 True. 아니면 실패로 끝내고 False."""
        if retryable and job["attempts"] < max_attempts:
            delay = timedelta(seconds=30 * (2 ** (job["attempts"] - 1)))
            self.conn.execute(
                "update jobs set status = 'queued', error = %s, run_after = now() + %s, updated_at = now() where id = %s",
                (error[:2000], delay, job["id"]),
            )
            return True
        with self.conn.transaction():
            self.conn.execute(
                "update jobs set status = 'failed', error = %s, finished_at = now(), updated_at = now() where id = %s",
                (error[:2000], job["id"]),
            )
            if job["artifact_id"]:
                self.conn.execute(
                    "update artifacts set status = 'failed', body = %s, updated_at = now() where id = %s",
                    (Jsonb({**(partial or {}), "error": error[:2000], "job_id": str(job["id"])}), job["artifact_id"]),
                )
            if job["type"] == "scout":
                self.conn.execute(
                    "update scout_runs set status = 'failed', error = %s, updated_at = now() where job_id = %s",
                    (error[:2000], job["id"]),
                )
            pid = (job.get("payload") or {}).get("promoId")
            if job["type"] in PROMO_TYPES and pid:
                # 컷 그리기가 실패하면 '실패', 영상 만들기가 실패하면 컷 고르기로 돌아가요 (저장된 컷·영상은 그대로)
                back = "failed" if job["type"] == "promo_shots" else "picking"
                self.conn.execute(
                    "update promo_videos set status = %s, error = %s, updated_at = now() where id = %s",
                    (back, error[:2000], pid),
                )
        return False

    # ── 홍보 영상 ──

    def promo_context(self, job: dict[str, Any], media: Any) -> dict[str, Any] | None:
        """홍보 영상 작업 자료: 연재 설정과 같은 승인 자료 + 표지 + 웹툰이면 잠근 인물 시트와 얼굴 카드."""
        from .promo import cover_bytes
        from .visual import face_card_key

        pid = (job.get("payload") or {}).get("promoId")
        promo = self.conn.execute("select * from promo_videos where id = %s", (pid,)).fetchone() if pid else None
        if promo is None:
            return None
        ctx = self.series_meta_context(job)
        if ctx is None:
            return None
        sheet_row = self.conn.execute(
            """select body from artifacts where series_id = %s and episode_id is null and stage = 'sheets'
               and status in ('approved','edited') order by updated_at desc limit 1""",
            (job["series_id"],),
        ).fetchone()
        sheets = []
        for ch in ((sheet_row or {}).get("body") or {}).get("characters") or []:
            if ch.get("name") and ch.get("sheet"):
                face = face_card_key(ch["sheet"])
                sheets.append({"name": ch["name"], "sheet": ch["sheet"], "face": face if media.get(face) else None})
        cover_key = promo["cover_key"] or ctx["series"]["cover_url"]
        ctx.update(
            {
                "promo": promo,
                "promo_id": str(promo["id"]),
                "state": dict(promo["state"] or {}),
                "sheets": sheets,
                "sheet_names": [c["name"] for c in sheets],
                "cover_key": cover_key,
                "cover": cover_bytes(media, cover_key),
                "payload": job.get("payload") or {},
                "direction": str((job.get("payload") or {}).get("direction") or "").strip(),
                "job_id": str(job["id"]),
                "seed": int(str(job["id"]).replace("-", "")[:6], 16),
            }
        )
        return ctx

    def save_promo(self, promo_id: str, state: dict[str, Any], status: str | None = None, error: str | None = None) -> None:
        """단위 하나가 끝날 때마다 바로 저장해요 (CLAUDE.md 1-1)."""
        self.conn.execute(
            """update promo_videos set state = %s, status = coalesce(%s::promo_status, status),
               error = case when %s::text is null then error else nullif(%s, '') end, updated_at = now() where id = %s""",
            (Jsonb(state), status, error, error or "", promo_id),
        )

    def finish_promo(self, job: dict[str, Any], promo_id: str, state: dict[str, Any], status: str, costs: list[dict[str, Any]]) -> None:
        with self.conn.transaction():
            self.save_promo(promo_id, state, status, error="")
            self.finish(job, {}, costs)

    # ── 소재 발굴 ──

    def scout_auto_enabled(self) -> bool:
        """소재 발굴 자동 실행이 켜져 있는지. 대표가 '소재 발굴' 화면에서 켜야만 켜져요 (기본 꺼짐)."""
        row = self.conn.execute("select value from studio_settings where key = 'scout_auto'").fetchone()
        return bool(row) and row["value"] == "on"

    def create_scout(self, trigger: str, focus: str = "", skip_if_recent_days: int = 0) -> dict[str, Any] | None:
        """소재 발굴 작업과 실행 기록을 만들어요. 최근에 이미 돌았으면(주간 예약 중복) 만들지 않아요."""
        with self.conn.transaction():
            if skip_if_recent_days:
                recent = self.conn.execute(
                    "select 1 from scout_runs where trigger = %s and status <> 'failed' and created_at > now() - %s limit 1",
                    (trigger, timedelta(days=skip_if_recent_days)),
                ).fetchone()
                if recent:
                    return None
            job = self.conn.execute(
                "insert into jobs (type, payload) values ('scout', %s) returning *", (Jsonb({"focus": focus}),)
            ).fetchone()
            run = self.conn.execute(
                "insert into scout_runs (job_id, trigger, focus) values (%s, %s, %s) returning id",
                (job["id"], trigger, focus),
            ).fetchone()
            payload = {"focus": focus, "run_id": str(run["id"])}
            return self.conn.execute(
                "update jobs set payload = %s where id = %s returning *", (Jsonb(payload), job["id"])
            ).fetchone()

    def scout_context(self, job: dict[str, Any]) -> dict[str, Any]:
        c = self.conn
        payload = job["payload"] or {}
        run = c.execute("select * from scout_runs where job_id = %s", (job["id"],)).fetchone()
        sources = [r["name"] for r in c.execute("select name from sources order by name").fetchall()]
        pending = [
            r["name"]
            for r in c.execute(
                "select body->>'name' as name from source_candidates where status = 'pending' order by created_at desc limit 40"
            ).fetchall()
        ]
        dismissed = c.execute(
            """select body->>'name' as name, dismiss_reason as reason from source_candidates
               where status = 'dismissed' order by updated_at desc limit 30"""
        ).fetchall()
        adopted = [
            r["name"]
            for r in c.execute(
                "select body->>'name' as name from source_candidates where status = 'adopted' order by updated_at desc limit 20"
            ).fetchall()
        ]
        titles = [r["title"] for r in c.execute("select title from series order by created_at desc limit 30").fetchall()]
        last = c.execute(
            "select report from scout_runs where status = 'done' and report is not null order by created_at desc limit 1"
        ).fetchone()
        return {
            "run_id": str(run["id"]) if run else payload.get("run_id"),
            "focus": payload.get("focus") or (run["focus"] if run else ""),
            # 라이브러리와 아직 검토 안 한 후보 모두와 겹치지 않게 해요
            "existing_sources": sources + pending,
            "dismissed": [dict(d) for d in dismissed],
            "adopted": adopted,
            "series_titles": titles,
            "last_summary": (last["report"] or {}).get("summary", "") if last else "",
            "count": int(payload.get("count") or 8),
        }

    def finish_scout(self, job: dict[str, Any], report: dict[str, Any], candidates: list[dict[str, Any]], costs: list[dict[str, Any]]) -> None:
        with self.conn.transaction():
            run = self.conn.execute(
                "update scout_runs set status = 'done', report = %s, error = null, updated_at = now() where job_id = %s returning id",
                (Jsonb(report), job["id"]),
            ).fetchone()
            if run is None:  # 실행 기록 없이 들어온 작업이면 새로 만들어요
                run = self.conn.execute(
                    "insert into scout_runs (job_id, status, report) values (%s, 'done', %s) returning id",
                    (job["id"], Jsonb(report)),
                ).fetchone()
            for cand in candidates:
                self.conn.execute(
                    "insert into source_candidates (run_id, body) values (%s, %s)", (run["id"], Jsonb(cand))
                )
            self.finish(job, {}, costs)

    def source_for_fill(self, job: dict[str, Any]) -> dict[str, Any] | None:
        sid = (job["payload"] or {}).get("source_id")
        if not sid:
            return None
        return self.conn.execute("select * from sources where id = %s", (sid,)).fetchone()

    def finish_source_fill(self, job: dict[str, Any], source: dict[str, Any], values: dict[str, Any], costs: list[dict[str, Any]]) -> list[str]:
        """비어 있는 칸만 채워요. 대표가 쓴 내용은 덮지 않아요. 채운 칸 이름을 돌려줘요."""
        filled: list[str] = []
        sets: list[str] = []
        params: list[Any] = []
        for col in ("era", "summary", "visual_notes", "caution"):
            if not (source.get(col) or "").strip() and values.get(col):
                sets.append(f"\"{col}\" = %s")
                params.append(values[col])
                filled.append(col)
        for col in ("rules", "references", "overlap_works"):
            if not source.get(col) and values.get(col):
                sets.append(f"\"{col}\" = %s")
                params.append(Jsonb(values[col]))
                filled.append(col)
        # 분류는 새 항목을 만들 때 대표가 골랐으면 그대로 둬요 (payload.category_unknown일 때만 바꿈)
        if (job["payload"] or {}).get("category_unknown") and values.get("category"):
            sets.append("category = %s")
            params.append(values["category"])
            filled.append("category")
        with self.conn.transaction():
            if sets:
                self.conn.execute(
                    f"update sources set {', '.join(sets)}, updated_at = now() where id = %s", (*params, source["id"])
                )
            self.finish(job, {}, costs)
        return filled

    # ── 연재 설정 채우기 ──

    def series_meta_context(self, job: dict[str, Any]) -> dict[str, Any] | None:
        c = self.conn
        series = c.execute("select * from series where id = %s", (job["series_id"],)).fetchone()
        if not series:
            return None
        sources = c.execute(
            """select s.name, s.summary from series_sources ss join sources s on s.id = ss.source_id
               where ss.series_id = %s order by s.name""",
            (job["series_id"],),
        ).fetchall()
        inputs: list[tuple[str, str]] = []
        for stage in ("concept", "story", "characters"):
            a = c.execute(
                """select body from artifacts where series_id = %s and episode_id is null and stage = %s
                   and status in ('approved','edited') order by updated_at desc limit 1""",
                (job["series_id"], stage),
            ).fetchone()
            if a:
                inputs.append((STAGE_LABEL_KO[stage], body_text(a["body"])))
        return {"series": series, "sources": sources, "inputs": inputs}

    def finish_series_meta(self, job: dict[str, Any], series: dict[str, Any], values: dict[str, str], costs: list[dict[str, Any]]) -> list[str]:
        """비어 있는 칸만 채워요 (제목은 '제목 미정'도 빈 칸으로 봐요)."""
        cols = {"title": "title", "titleEn": "title_en", "logline": "logline", "loglineEn": "logline_en", "rootNote": "root_note", "rootNoteEn": "root_note_en"}
        sets, params, filled = [], [], []
        for key, col in cols.items():
            cur = (series.get(col) or "").strip()
            empty = not cur or (col == "title" and cur == "제목 미정")
            if empty and values.get(key):
                sets.append(f'"{col}" = %s')
                params.append(values[key])
                filled.append(col)
        with self.conn.transaction():
            if sets:
                self.conn.execute(
                    f"update series set {', '.join(sets)}, updated_at = now() where id = %s", (*params, series["id"])
                )
            self.finish(job, {}, costs)
        return filled

    # ── AI 표지 ──

    def cover_context(self, job: dict[str, Any], media: Any) -> dict[str, Any] | None:
        """표지 그림 지시에 쓸 자료: 연재 설정과 같은 승인 자료 + 웹툰이면 화풍과 주인공 시트 그림."""
        ctx = self.series_meta_context(job)
        if ctx is None:
            return None
        c = self.conn
        style = c.execute(
            """select body from artifacts where series_id = %s and episode_id is null and stage = 'style'
               and status in ('approved','edited') order by updated_at desc limit 1""",
            (job["series_id"],),
        ).fetchone()
        if style:
            ctx["inputs"].append((STAGE_LABEL_KO["style"], body_text(style["body"])))
        sheet = c.execute(
            """select body->'characters'->0->>'sheet' as k from artifacts where series_id = %s and episode_id is null
               and stage = 'sheets' and status in ('approved','edited') order by updated_at desc limit 1""",
            (job["series_id"],),
        ).fetchone()
        ref = media.get(sheet["k"]) if sheet and sheet["k"] else None
        ctx["reference"] = ref
        ctx["has_reference"] = bool(ref)
        ctx["direction"] = str((job.get("payload") or {}).get("direction") or "").strip()
        try:
            ctx["count"] = max(1, min(4, int((job.get("payload") or {}).get("count") or COVER_COUNT)))
        except (TypeError, ValueError):
            ctx["count"] = COVER_COUNT
        ctx["job_id"] = str(job["id"])
        ctx["seed"] = int(str(job["id"]).replace("-", "")[:6], 16)
        prev = ((ctx["series"].get("brief") or {}).get("coverAI") or {})
        ctx["saved"] = prev if prev.get("jobId") == str(job["id"]) else {}
        return ctx

    def save_cover(self, job: dict[str, Any], state: dict[str, Any], done: bool = False) -> None:
        """표지 진행 상황을 바로 저장해요 (그림 한 장마다). 다시 시작하면 이걸 보고 이어 그려요."""
        data = {
            "jobId": str(job["id"]),
            "prompt": state.get("prompt", ""),
            "idea": state.get("idea", ""),
            "images": state.get("images", []),
            "direction": str((job.get("payload") or {}).get("direction") or ""),
            "done": done,
            "at": datetime.now(timezone.utc).isoformat(),
        }
        self.conn.execute(
            "update series set brief = brief || jsonb_build_object('coverAI', %s::jsonb), updated_at = now() where id = %s",
            (json.dumps(data, ensure_ascii=False), job["series_id"]),
        )

    def finish_cover(self, job: dict[str, Any], state: dict[str, Any], costs: list[dict[str, Any]]) -> None:
        with self.conn.transaction():
            self.save_cover(job, state, done=True)
            self.finish(job, {}, costs)

    def finish_style_scout(self, job: dict[str, Any], works: list[dict[str, Any]], costs: list[dict[str, Any]]) -> None:
        """찾은 참고작을 작품 설정(brief.styleSuggestions)에 넣어요. 새로 찾으면 전에 고른 것은 풀어요."""
        data = {"at": datetime.now(timezone.utc).isoformat(), "works": works}
        with self.conn.transaction():
            self.conn.execute(
                """update series set brief = (brief - 'styleChoice') || jsonb_build_object('styleSuggestions', %s::jsonb),
                   updated_at = now() where id = %s""",
                (json.dumps(data, ensure_ascii=False), job["series_id"]),
            )
            self.finish(job, {}, costs)

    # ── 작가 스타일 후보 (웹소설) ──

    def author_style_context(self, job: dict[str, Any]) -> dict[str, Any] | None:
        """후보 설계에 쓸 자료: 승인한 기획·스토리·인물 + 대표의 방향·글. 같은 작업을 다시 시작하면 저장된 후보를 이어 써요."""
        ctx = self.series_meta_context(job)
        if ctx is None:
            return None
        payload = job.get("payload") or {}
        ctx["direction"] = str(payload.get("direction") or "").strip()[:500]
        ctx["sample"] = str(payload.get("sample") or "").strip()[:3000]
        ctx["presets"] = [str(k) for k in (payload.get("presets") or []) if k][:10]
        ctx["job_id"] = str(job["id"])
        prev = (ctx["series"].get("brief") or {}).get("authorStyleDraft") or {}
        ctx["saved"] = prev if prev.get("jobId") == str(job["id"]) else {}
        # '후보 더 만들기': 지난 후보와 시험 장면은 그대로 두고 새 후보만 붙여요 (지난 후보의 돈을 버리지 않게)
        ctx["keep"] = (
            {"scene": prev.get("scene") or {}, "candidates": prev.get("candidates") or []}
            if payload.get("append") and not ctx["saved"] and prev.get("candidates")
            else {}
        )
        return ctx

    def save_author_draft(self, job: dict[str, Any], state: dict[str, Any], done: bool = False) -> None:
        """후보와 시험 문단을 나오는 대로 바로 저장해요 (CLAUDE.md 1-1). 다시 시작하면 이걸 보고 남은 것만 써요."""
        data = {
            "jobId": str(job["id"]),
            "scene": state.get("scene") or {},
            "candidates": state.get("candidates") or [],
            "direction": str((job.get("payload") or {}).get("direction") or ""),
            "fromSample": bool((job.get("payload") or {}).get("sample")),
            "done": done,
            "at": datetime.now(timezone.utc).isoformat(),
        }
        self.conn.execute(
            "update series set brief = brief || jsonb_build_object('authorStyleDraft', %s::jsonb), updated_at = now() where id = %s",
            (json.dumps(data, ensure_ascii=False), job["series_id"]),
        )

    def finish_author_style(self, job: dict[str, Any], state: dict[str, Any], costs: list[dict[str, Any]]) -> None:
        with self.conn.transaction():
            self.save_author_draft(job, state, done=True)
            self.finish(job, {}, costs)

    def episode_meta_context(self, job: dict[str, Any]) -> dict[str, Any] | None:
        c = self.conn
        ep = c.execute("select * from episodes where id = %s", (job["episode_id"],)).fetchone()
        series = c.execute("select title from series where id = %s", (job["series_id"],)).fetchone()
        if not ep or not series:
            return None
        story = c.execute(
            """select body from artifacts where series_id = %s and episode_id is null and stage = 'story'
               and status in ('approved','edited') order by updated_at desc limit 1""",
            (job["series_id"],),
        ).fetchone()
        story_text = body_text(story["body"]) if story else ""
        part = self._part_for(job["series_id"], ep["number"])
        if story_text and part:
            # 1부 뒤 회차는 ②+ 다음 부 설계의 회차별 요약에서 제목과 한 줄 요약을 가져와요
            story_text = f"## ②+ 다음 부 설계 ({part[0]}~{part[1]}화)\n{part[2]}\n\n{story_text}"
        return {"episode": ep, "number": ep["number"], "series_title": series["title"], "story": story_text}

    def finish_episode_meta(self, job: dict[str, Any], ep: dict[str, Any], values: dict[str, str], costs: list[dict[str, Any]]) -> list[str]:
        """비어 있는 칸만 채워요."""
        cols = {"title": "title", "titleEn": "title_en", "logline": "logline"}
        sets, params, filled = [], [], []
        for key, col in cols.items():
            if not (ep.get(col) or "").strip() and values.get(key):
                sets.append(f'"{col}" = %s')
                params.append(values[key])
                filled.append(col)
        with self.conn.transaction():
            if sets:
                self.conn.execute(f"update episodes set {', '.join(sets)}, updated_at = now() where id = %s", (*params, ep["id"]))
            self.finish(job, {}, costs)
        return filled

    # ── 줄거리 장부 (docs/02 8장) ──

    def _parts(self, series_id: Any) -> list[tuple[int, int, str]]:
        """승인한 ②+ 다음 부 설계들 [(시작 화, 끝 화, 글)]. 같은 범위는 가장 최근 것만."""
        rows = self.conn.execute(
            """select body from artifacts where series_id = %s and episode_id is null and stage = 'part'
               and status in ('approved','edited') order by created_at desc""",
            (series_id,),
        ).fetchall()
        out: dict[tuple[int, int], str] = {}
        for r in rows:
            text = body_text(r["body"])
            rng = part_range(text)
            if rng and rng not in out:
                out[rng] = text
        return sorted(((a, b, t) for (a, b), t in out.items()), key=lambda x: x[0])

    def _part_for(self, series_id: Any, number: int) -> tuple[int, int, str] | None:
        cover = [p for p in self._parts(series_id) if p[0] <= number <= p[1]]
        return cover[-1] if cover else None

    def ledger_rows(self, series_id: Any, before: int | None = None) -> list[dict[str, Any]]:
        if before is None:
            return self.conn.execute(
                "select number, entry from story_ledger where series_id = %s order by number", (series_id,)
            ).fetchall()
        return self.conn.execute(
            "select number, entry from story_ledger where series_id = %s and number < %s order by number", (series_id, before)
        ).fetchall()

    def ledger_context(self, job: dict[str, Any]) -> dict[str, Any]:
        """승인된 플롯이 있는 회차를 1화부터 빈틈없이 이어지는 데까지. 저장된 장부 줄도 함께 (이어서 정리하려고)."""
        c = self.conn
        story = c.execute(
            """select body from artifacts where series_id = %s and episode_id is null and stage = 'story'
               and status in ('approved','edited') order by created_at desc limit 1""",
            (job["series_id"],),
        ).fetchone()
        plots = c.execute(
            """select distinct on (e.number) e.number, e.id as episode_id, a.id as plot_id, a.body
               from episodes e join artifacts a on a.episode_id = e.id
               where e.series_id = %s and a.stage = 'plot' and a.status in ('approved','edited')
               order by e.number, a.created_at desc""",
            (job["series_id"],),
        ).fetchall()
        saved = {
            r["episode_id"]: r
            for r in c.execute("select episode_id, number, entry from story_ledger where series_id = %s", (job["series_id"],)).fetchall()
        }
        eps: list[dict[str, Any]] = []
        for i, p in enumerate(plots):
            if p["number"] != i + 1:  # 빠진 회차가 있으면 그 앞까지만 (앞 이야기를 모른 채 정리하지 않아요)
                break
            text = body_text(p["body"])
            key = f"{p['plot_id']}:{hashlib.sha1(json.dumps(p['body'], sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:16]}"
            row = saved.get(p["episode_id"])
            eps.append(
                {
                    "number": p["number"],
                    "episode_id": p["episode_id"],
                    "plot_artifact_id": p["plot_id"],
                    "plot_id": key,
                    "plot": text,
                    "saved": {"plot_id": (row["entry"] or {}).get("_plot_key"), "entry": row["entry"]} if row and row["number"] == p["number"] else None,
                }
            )
        return {"story": body_text(story["body"]) if story else "", "episodes": eps}

    def save_ledger(self, series_id: Any, ep: dict[str, Any], entry: dict[str, Any]) -> None:
        """회차 하나를 정리하자마자 저장해요 (CLAUDE.md 1-1)."""
        self.conn.execute(
            """insert into story_ledger (series_id, episode_id, number, plot_artifact_id, entry)
               values (%s, %s, %s, %s, %s)
               on conflict (episode_id) do update set number = excluded.number, plot_artifact_id = excluded.plot_artifact_id,
                 entry = excluded.entry, updated_at = now()""",
            (series_id, ep["episode_id"], ep["number"], ep["plot_artifact_id"], Jsonb({**entry, "_plot_key": ep["plot_id"]})),
        )

    def add_glossary_terms(self, series_id: Any, terms: list[dict[str, Any]]) -> list[str]:
        """집필 다듬기에서 찾은 용어 풀이를 작품 용어 풀이(brief.voice.glossary)에 더해요.
        대표가 적은 말은 건드리지 않고, 한 번 자동으로 넣었던 말(glossaryAutoSeen)은 대표가 지웠어도 다시 넣지 않아요.
        문체 프로필이 없는 작품은 넣지 않아요 (프로필이 생기면 난이도 규칙이 새로 붙어서요)."""
        with self.conn.transaction():
            row = self.conn.execute("select brief from series where id = %s for update", (series_id,)).fetchone()
            brief = (row or {}).get("brief") or {}
            voice = brief.get("voice")
            if not isinstance(voice, dict):
                return []
            gloss = [g for g in voice.get("glossary") or [] if isinstance(g, dict)]
            seen = [str(t) for t in voice.get("glossaryAutoSeen") or []]
            hidden = {str(h.get("term") or "") for h in brief.get("glossHidden") or [] if isinstance(h, dict)}
            have = {str(g.get("term") or "") for g in gloss} | set(seen) | hidden
            added: list[str] = []
            for t in terms or []:
                term, meaning = str(t.get("term") or "").strip(), str(t.get("meaning") or "").strip()
                if not term or not meaning or term in have or len(gloss) >= 60:
                    continue
                gloss.append({"term": term[:30], "meaning": meaning[:160]})
                have.add(term)
                seen.append(term)
                added.append(term)
            if not added:
                return []
            voice = {**voice, "glossary": gloss, "glossaryAutoSeen": seen[-300:]}
            self.conn.execute(
                "update series set brief = brief || jsonb_build_object('voice', %s::jsonb), updated_at = now() where id = %s",
                (Jsonb(voice), series_id),
            )
            return added

    def trim_ledger(self, series_id: Any, after: int) -> None:
        """앞 회차를 새로 정리했는데 그 뒤가 끊겼으면, 옛 흐름으로 만든 뒤쪽 장부 줄은 지워요 (다시 승인하면 새로 쌓여요)."""
        self.conn.execute("delete from story_ledger where series_id = %s and number > %s", (series_id, after))

    # ── 에이전트에게 줄 맥락 ──

    def context(self, job: dict[str, Any]) -> dict[str, Any]:
        c = self.conn
        series = c.execute("select * from series where id = %s", (job["series_id"],)).fetchone()
        sources = c.execute(
            """select s.* from series_sources ss join sources s on s.id = ss.source_id
               where ss.series_id = %s order by s.name""",
            (job["series_id"],),
        ).fetchall()
        artifact = c.execute("select * from artifacts where id = %s", (job["artifact_id"],)).fetchone()
        episode = None
        if job["episode_id"]:
            episode = c.execute("select * from episodes where id = %s", (job["episode_id"],)).fetchone()

        inputs: list[tuple[str, str]] = []
        input_bodies: dict[str, Any] = {}
        for aid in artifact["input_artifact_ids"]:
            a = c.execute("select stage, body from artifacts where id = %s", (aid,)).fetchone()
            if a:
                input_bodies[a["stage"]] = a["body"]
                inputs.append((STAGE_LABEL_KO.get(a["stage"], a["stage"]), body_text(a["body"])))

        # 회차 단계는 바로 앞 회차들의 승인된 대본 요약을 함께 줘요 (설정 모순 방지)
        if episode and job["type"] == "plot":
            prev = c.execute(
                """select e.number, a.body from artifacts a join episodes e on e.id = a.episode_id
                   where a.series_id = %s and a.stage = 'plot' and a.status in ('approved','edited')
                     and e.number < %s order by e.number desc, a.created_at desc limit 3""",
                (job["series_id"], episode["number"]),
            ).fetchall()
            for p in reversed(prev):
                inputs.append((f"{p['number']}화 대본 (이전 회차)", body_text(p["body"])[:6000]))

        # 결말까지 이어지게 (docs/02 8장): 이번 회차가 속한 ②+ 다음 부 설계와 1화부터의 줄거리 장부를 함께 줘요
        ledger_must: list[str] = []
        if job["type"] == "part":
            for a, b, text in self._parts(job["series_id"]):
                inputs.append((f"이미 승인한 부 설계 ({a}~{b}화)", text))
            rows = self.ledger_rows(job["series_id"])
            if rows:
                inputs.append((f"줄거리 장부 (1~{rows[-1]['number']}화)", render_ledger(rows)))
        elif episode and job["type"] in ("plot", "manuscript", "copyedit"):
            part = self._part_for(job["series_id"], episode["number"])
            if part:
                inputs.append((f"이번 부 설계 ({part[0]}~{part[1]}화)", part[2]))
            rows = self.ledger_rows(job["series_id"], episode["number"])
            if rows:
                inputs.append((f"줄거리 장부 (1~{rows[-1]['number']}화)", render_ledger(rows)))
                if job["type"] == "plot":
                    ledger_must = ledger_musts(rows, episode["number"])

        # 웹소설 ⑥ 집필·⑦ 퇴고: 지난 회 본문을 처음부터 끝까지 줘서 이어지게 해요 (퇴고본이 있으면 퇴고본, 없으면 집필 원고).
        # 끝부분만 주면 지난 회 중간에 나온 사실(누가 한 말인지, 물건 색 등)을 틀려서 전체를 줘요 (대표 요청 2026-12-15).
        # 같은 inputs가 설정 충돌·흐름 점수 검사에도 들어가요. 아주 긴 원고만 PREV_EPISODE_MAX자에서 끝부분을 남기고 잘라요.
        if episode and job["type"] in ("manuscript", "copyedit"):
            prev = c.execute(
                """select e.number, a.stage, a.body from artifacts a join episodes e on e.id = a.episode_id
                   where a.series_id = %s and a.stage in ('copyedit','manuscript') and a.status in ('approved','edited')
                     and e.number < %s order by e.number desc, (a.stage = 'copyedit') desc, a.created_at desc limit 1""",
                (job["series_id"], episode["number"]),
            ).fetchone()
            if prev:
                text = body_text(prev["body"])
                inputs.append((f"{prev['number']}화 본문 전체 (지난 회)", text[-PREV_EPISODE_MAX:]))

        # 웹소설 ⑥ 집필: 앞 회차 다듬기에서 찾은 버릇 표현(최근 3화)을 줘서 같은 표현을 되풀이하지 않게 해요
        habits: list[str] = []
        if episode and job["type"] == "manuscript":
            rows = c.execute(
                """select distinct on (e.number) e.number, a.body from artifacts a join episodes e on e.id = a.episode_id
                   where a.series_id = %s and a.stage = 'manuscript' and a.status in ('approved','edited') and e.number < %s
                   order by e.number desc, a.created_at desc limit 3""",
                (job["series_id"], episode["number"]),
            ).fetchall()
            for r in rows:
                for h in (r["body"] or {}).get("habits") or [] if isinstance(r["body"], dict) else []:
                    if isinstance(h, str) and h.strip() and h not in habits:
                        habits.append(h.strip())

        # ⑧ 영어판(웹소설)·말풍선(웹툰): 지난 회 영어판의 용어집을 줘서 이름·호칭·용어를 회차마다 같게 옮겨요
        prev_glossary: list[dict[str, Any]] = []
        if episode and job["type"] in ("translate", "lettering"):
            prev = c.execute(
                """select a.body from artifacts a join episodes e on e.id = a.episode_id
                   where a.series_id = %s and a.stage = %s and a.status in ('approved','edited')
                     and e.number < %s order by e.number desc, a.created_at desc limit 1""",
                (job["series_id"], job["type"], episode["number"]),
            ).fetchone()
            if prev and isinstance(prev["body"], dict):
                prev_glossary = [g for g in prev["body"].get("glossary") or [] if isinstance(g, dict)][:200]

        # ④+ 인물 시트: 다른 작품의 주요 인물 외모를 함께 줘서 작품끼리 얼굴이 겹치지 않게 해요
        other_faces: list[dict[str, Any]] = []
        if job["type"] == "sheets":
            rows = c.execute(
                """select distinct on (a.series_id) s.title, a.body from artifacts a join series s on s.id = a.series_id
                   where a.stage = 'sheets' and a.status in ('approved','edited') and a.series_id <> %s
                   order by a.series_id, a.created_at desc limit 20""",
                (job["series_id"],),
            ).fetchall()
            for r in rows:
                for ch in (r["body"] or {}).get("characters") or []:
                    if ch.get("kind", "person") == "person" and ch.get("role", "main") in ("main", "supporting") and ch.get("appearance"):
                        other_faces.append({"series": r["title"], "name": ch.get("name", ""), "appearance": ch["appearance"]})
            other_faces = other_faces[:24]

        # ⑦ 작화 검사기 눈 맞추기: 대표가 작화 결과에서 '좋아요'·'AI 같아요'로 판정한 컷 (모든 작품, 최근 것부터)
        judge_examples: list[dict[str, Any]] = []
        if job["type"] == "art":
            judge_examples = [
                r["p"]
                for r in c.execute(
                    """select p from artifacts a, jsonb_array_elements(case when jsonb_typeof(a.body->'panels') = 'array'
                       then a.body->'panels' else '[]'::jsonb end) p
                       where a.stage = 'art' and p ? 'owner_verdict' order by a.updated_at desc limit 30"""
                ).fetchall()
            ]

        versions = c.execute(
            """select g.scope, v.version, v.body from guideline_versions v join guidelines g on g.id = v.guideline_id
               where v.id = any(%s::uuid[])""",
            (artifact["guideline_version_ids"],),
        ).fetchall()
        order = {"global": 0, "genre": 1, "series": 2, "episode": 3}
        versions.sort(key=lambda v: order[v["scope"]])

        previous = None
        previous_body = None
        payload = job["payload"] or {}
        if payload.get("base_artifact_id"):
            prev_row = c.execute("select body from artifacts where id = %s", (payload["base_artifact_id"],)).fetchone()
        elif artifact["attempt"] > 1:
            prev_row = c.execute(
                """select body from artifacts where series_id = %s and stage = %s
                   and episode_id is not distinct from %s and attempt = %s order by created_at desc limit 1""",
                (job["series_id"], job["type"], job["episode_id"], artifact["attempt"] - 1),
            ).fetchone()
        else:
            prev_row = None
        if prev_row:
            previous_body = prev_row["body"]
            previous = body_text(prev_row["body"])

        banned = []
        if job["type"] in ("lettering", "review", "copyedit", "translate"):
            banned = c.execute("select kind, term from banned_terms where active").fetchall()

        return {
            "series": series,
            "sources": sources,
            "episode": episode,
            "inputs": inputs,
            "guidelines": versions,
            "instruction": payload.get("instruction") or artifact["owner_note"],
            "previous_attempt": previous,
            "previous_body": previous_body,
            "input_bodies": input_bodies,
            "prev_glossary": prev_glossary,
            "ledger_musts": ledger_must,
            "habits": habits[:12],
            "payload": payload,
            "artifact_id": str(artifact["id"]),
            "attempt": artifact["attempt"],
            "banned_terms": banned,
            "other_faces": other_faces,
            "judge_examples": judge_examples,
        }


def body_text(body: dict[str, Any]) -> str:
    if isinstance(body, dict) and isinstance(body.get("markdown"), str):
        return body["markdown"]
    return json.dumps(body, ensure_ascii=False, indent=2)

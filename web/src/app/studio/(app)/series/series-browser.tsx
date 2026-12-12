"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, cx } from "@/components/ui";
import { GENRES, SERIES_STATUS } from "@/lib/labels";
import {
  applyFilters,
  DEFAULT_QUERY,
  daysText,
  LIST_DAY_LABEL,
  LIST_DAYS,
  LIST_STATUSES,
  listSeries,
  type ListQuery,
  type SeriesListItem,
  SORTS,
  type SortKey,
  summary,
  todayKey,
  toSearch,
  VIEW_COOKIE,
} from "@/lib/series-list";

/** 다음에 열 때도 같은 보기로 (서버가 이 쿠키를 읽어요) */
function rememberView(view: ListQuery["view"]) {
  document.cookie = `${VIEW_COOKIE}=${view}; path=/studio; max-age=31536000; samesite=lax`;
}

const STATUS_TONE = { planning: "neutral", production: "ochre", serializing: "indigo", hiatus: "plum", completed: "pine" } as const;

function ago(iso: string, now: number): string {
  const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (m < 1) return "방금";
  if (m < 60) return `${m}분 전`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}시간 전`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}일 전`;
  return new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeZone: "Asia/Seoul" }).format(new Date(iso));
}

function nextText(iso: string | null): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat("ko-KR", { month: "numeric", day: "numeric", weekday: "short", hour: "numeric", timeZone: "Asia/Seoul" }).format(new Date(iso));
}

function Chip({ on, onClick, children, accent }: { on: boolean; onClick: () => void; children: React.ReactNode; accent?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cx(
        "inline-flex h-8 shrink-0 items-center gap-1 rounded-full border px-3 text-[12.5px] whitespace-nowrap transition-colors",
        on ? "border-ink bg-ink text-paper" : "border-line-strong text-ink-soft hover:bg-paper-sunk",
        accent && !on && "border-seal/50 text-seal",
      )}
    >
      {children}
    </button>
  );
}

function Count({ n, on }: { n: number; on: boolean }) {
  return <span className={cx("text-[11px] tabular-nums", on ? "text-paper/70" : "text-ink-faint")}>{n}</span>;
}

function Cover({ s, className }: { s: SeriesListItem; className?: string }) {
  return (
    <div className={cx("hanji relative flex shrink-0 items-end overflow-hidden bg-paper-sunk", className)}>
      {s.coverUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={s.coverUrl} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <span className="p-1.5 font-serif text-[11px] leading-tight font-semibold text-ink-soft">{s.title}</span>
      )}
    </div>
  );
}

function Progress({ s }: { s: SeriesListItem }) {
  const pct = s.stagesTotal ? Math.round((s.stagesDone / s.stagesTotal) * 100) : 0;
  return (
    <div className="min-w-0">
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-paper-sunk">
        <div className={cx("h-full rounded-full", pct === 100 ? "bg-pine" : "bg-indigo")} style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-1 text-[11px] text-ink-faint">
        작품 단계 {s.stagesDone}/{s.stagesTotal}
      </div>
    </div>
  );
}

function Todo({ s }: { s: SeriesListItem }) {
  if (!s.review && !s.failed && !s.generating) return <span className="text-[12px] text-ink-faint">—</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {s.review ? <Badge tone="seal">검토 {s.review}</Badge> : null}
      {s.failed ? <Badge tone="plum">실패 {s.failed}</Badge> : null}
      {s.generating ? <Badge tone="indigo">생성 중</Badge> : null}
    </span>
  );
}

function Row({ s, now }: { s: SeriesListItem; now: number }) {
  const days = daysText(s.scheduleDays);
  return (
    <Link
      href={`/studio/series/${s.id}`}
      className="grid grid-cols-[52px_1fr] gap-x-3 gap-y-2 px-3 py-3 transition-colors hover:bg-paper-sunk/60 md:grid-cols-[52px_minmax(0,2.4fr)_88px_76px_minmax(0,1.1fr)_96px_minmax(0,1fr)_72px] md:items-center md:gap-x-4 md:px-4"
    >
      <Cover s={s} className="row-span-3 aspect-[3/4] w-[52px] rounded-[4px] md:row-span-1" />
      <div className="min-w-0">
        <div className="truncate font-serif text-[15px] font-semibold">{s.title}</div>
        <div className="mt-1 flex flex-wrap items-center gap-1">
          <Badge tone={s.format === "novel" ? "pine" : "neutral"}>{s.format === "novel" ? "웹소설" : "웹툰"}</Badge>
          <Badge>{s.genre}</Badge>
          {s.isDummy ? <Badge tone="ochre">샘플</Badge> : null}
          <span className="md:hidden">
            <Badge tone={STATUS_TONE[s.status]}>{SERIES_STATUS[s.status]}</Badge>
          </span>
        </div>
      </div>
      <div className="hidden md:block">
        <Badge tone={STATUS_TONE[s.status]}>{SERIES_STATUS[s.status]}</Badge>
      </div>
      {/* 휴대폰: 요일·회차·할 일을 한 줄로 */}
      <div className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-soft md:col-start-auto md:block">
        <span className={cx(days ? "text-ink" : "text-ink-faint")}>{days || "요일 없음"}</span>
        <span className="md:hidden">
          {s.episodes}화{s.published ? ` · 공개 ${s.published}` : ""}
        </span>
        {s.review || s.failed || s.generating ? (
          <span className="md:hidden">
            <Todo s={s} />
          </span>
        ) : null}
      </div>
      <div className="col-start-2 md:col-start-auto">
        <Progress s={s} />
      </div>
      <div className="hidden text-[12.5px] md:block">
        <div>
          {s.episodes}화{s.published ? <span className="text-ink-faint"> · 공개 {s.published}</span> : null}
        </div>
        {s.nextPublishAt ? <div className="text-[11px] text-ink-faint">다음 {nextText(s.nextPublishAt)}</div> : null}
      </div>
      <div className="hidden md:block">
        <Todo s={s} />
      </div>
      <div className="hidden text-right text-[11.5px] text-ink-faint md:block" suppressHydrationWarning>
        {ago(s.updatedAt, now)}
      </div>
    </Link>
  );
}

function Tile({ s, now }: { s: SeriesListItem; now: number }) {
  const days = daysText(s.scheduleDays);
  return (
    <Link href={`/studio/series/${s.id}`} className="group">
      <div className="relative">
        <Cover s={s} className="aspect-[3/4] w-full rounded-[var(--radius-card)] border border-line transition-colors group-hover:border-line-strong" />
        <div className="absolute top-1.5 left-1.5 flex flex-wrap gap-1">
          {s.review ? <Badge tone="seal">검토 {s.review}</Badge> : null}
          {s.failed ? <Badge tone="plum">실패 {s.failed}</Badge> : null}
        </div>
        {days ? <span className="absolute right-1.5 bottom-1.5 rounded-full bg-ink/75 px-2 py-0.5 text-[11px] text-paper">{days}</span> : null}
      </div>
      <div className="mt-2 truncate font-serif text-[14px] font-semibold">{s.title}</div>
      <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-ink-faint">
        <span className={cx(s.status === "serializing" && "text-indigo")}>{SERIES_STATUS[s.status]}</span>·
        <span>{s.format === "novel" ? "웹소설" : "웹툰"}</span>·<span>{s.episodes}화</span>·
        <span suppressHydrationWarning>{ago(s.updatedAt, now)}</span>
      </div>
    </Link>
  );
}

export function SeriesBrowser({ items, initial }: { items: SeriesListItem[]; initial: ListQuery }) {
  const [q, setQ] = useState<ListQuery>(initial);
  const [now] = useState(() => Date.now());
  const search = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<ListQuery>) => setQ((prev) => ({ ...prev, ...patch }));

  // 조건을 주소에 남겨서 작품을 열었다가 돌아와도 그대로
  useEffect(() => {
    const url = `${window.location.pathname}${toSearch(q)}`;
    if (url !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(window.history.state, "", url);
  }, [q]);

  // '/'를 누르면 검색 칸으로
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) && !t.isContentEditable) {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const shown = useMemo(() => listSeries(items, q), [items, q]);
  const sum = useMemo(() => summary(items, new Date(now)), [items, now]);
  const today = todayKey(new Date(now));
  const forStatus = useMemo(() => applyFilters(items, q, "status"), [items, q]);
  const forDay = useMemo(() => applyFilters(items, q, "day"), [items, q]);
  const forFormat = useMemo(() => applyFilters(items, q, "format"), [items, q]);
  const genres = useMemo(() => GENRES.filter((g) => items.some((s) => s.genre === g)), [items]);
  const filtered = toSearch({ ...q, sort: DEFAULT_QUERY.sort, view: DEFAULT_QUERY.view }) !== "";

  const setView = (view: ListQuery["view"]) => {
    rememberView(view);
    set({ view });
  };

  return (
    <div>
      {/* 오늘 할 일 요약: 누르면 그 조건으로 걸러요 */}
      <div className="mb-4 grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={() => set({ ...DEFAULT_QUERY, sort: q.sort, view: q.view, day: today, status: "serializing" })}
          className="rounded-[var(--radius-card)] border border-line bg-paper-raised px-3 py-2.5 text-left hover:border-line-strong"
        >
          <div className="text-[11.5px] text-ink-faint">오늘({LIST_DAY_LABEL[today]}) 연재</div>
          <div className="font-serif text-[20px] font-semibold tabular-nums">{sum.todaySerial}<span className="ml-0.5 text-[12px] font-normal text-ink-faint">편</span></div>
        </button>
        <button
          type="button"
          onClick={() => set({ ...DEFAULT_QUERY, view: q.view, todo: true, sort: "todo" })}
          className="rounded-[var(--radius-card)] border border-line bg-paper-raised px-3 py-2.5 text-left hover:border-line-strong"
        >
          <div className="text-[11.5px] text-ink-faint">검토 기다리는 작품</div>
          <div className={cx("font-serif text-[20px] font-semibold tabular-nums", sum.review > 0 && "text-seal")}>
            {sum.review}<span className="ml-0.5 text-[12px] font-normal text-ink-faint">편</span>
          </div>
        </button>
        <button
          type="button"
          onClick={() => set({ ...DEFAULT_QUERY, view: q.view, todo: true, sort: "todo" })}
          className="rounded-[var(--radius-card)] border border-line bg-paper-raised px-3 py-2.5 text-left hover:border-line-strong"
        >
          <div className="text-[11.5px] text-ink-faint">실패한 작업 있는 작품</div>
          <div className={cx("font-serif text-[20px] font-semibold tabular-nums", sum.failed > 0 && "text-plum")}>
            {sum.failed}<span className="ml-0.5 text-[12px] font-normal text-ink-faint">편</span>
          </div>
        </button>
      </div>

      {/* 검색·정렬·보기 */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-[260px]">
          <span className="sr-only">작품 검색</span>
          <svg aria-hidden viewBox="0 0 20 20" className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-faint">
            <circle cx="9" cy="9" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
            <path d="M13.2 13.2 17 17" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          <input
            ref={search}
            type="search"
            value={q.q}
            onChange={(e) => set({ q: e.target.value })}
            placeholder="제목, 영어 제목, 장르, 태그로 찾기"
            className="h-10 w-full rounded-[5px] border border-line-strong bg-paper-raised pr-3 pl-9 text-[14px] placeholder:text-ink-faint focus:border-indigo focus:outline-none"
          />
        </label>
        <select
          aria-label="정렬"
          value={q.sort}
          onChange={(e) => set({ sort: e.target.value as SortKey })}
          className="h-10 rounded-[5px] border border-line-strong bg-paper-raised px-2.5 text-[13px]"
        >
          {Object.entries(SORTS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <div className="inline-flex h-10 overflow-hidden rounded-[5px] border border-line-strong text-[13px]" role="group" aria-label="보기 방식">
          {(["list", "grid"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={q.view === v}
              onClick={() => setView(v)}
              className={cx("px-3", q.view === v ? "bg-ink text-paper" : "text-ink-soft hover:bg-paper-sunk")}
            >
              {v === "list" ? "목록" : "표지"}
            </button>
          ))}
        </div>
      </div>

      {/* 거르기: 상태 / 요일 / 형식·장르·할 일 */}
      <div className="mt-3 space-y-2 rounded-[var(--radius-card)] border border-line bg-paper-raised px-3 py-3">
        <div className="flex items-center gap-2">
          <span className="w-9 shrink-0 text-[12px] text-ink-faint">상태</span>
          <div className="-my-1 flex gap-1.5 overflow-x-auto py-1">
            <Chip on={!q.status} onClick={() => set({ status: "" })}>
              전체 <Count n={forStatus.length} on={!q.status} />
            </Chip>
            {LIST_STATUSES.map((st) => {
              const n = forStatus.filter((s) => s.status === st).length;
              return (
                <Chip key={st} on={q.status === st} onClick={() => set({ status: q.status === st ? "" : st })}>
                  {SERIES_STATUS[st]} <Count n={n} on={q.status === st} />
                </Chip>
              );
            })}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-9 shrink-0 text-[12px] text-ink-faint">요일</span>
          <div className="-my-1 flex gap-1.5 overflow-x-auto py-1">
            <Chip on={!q.day} onClick={() => set({ day: "" })}>
              전체
            </Chip>
            {LIST_DAYS.map((d) => {
              const n = forDay.filter((s) => s.scheduleDays.includes(d)).length;
              return (
                <Chip key={d} on={q.day === d} accent={d === today} onClick={() => set({ day: q.day === d ? "" : d })}>
                  {LIST_DAY_LABEL[d]}
                  {d === today ? <span className="text-[10.5px]">오늘</span> : null}
                  <Count n={n} on={q.day === d} />
                </Chip>
              );
            })}
            <Chip on={q.day === "none"} onClick={() => set({ day: q.day === "none" ? "" : "none" })}>
              요일 없음 <Count n={forDay.filter((s) => !s.scheduleDays.length).length} on={q.day === "none"} />
            </Chip>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-9 shrink-0 text-[12px] text-ink-faint">형식</span>
          <div className="flex gap-1.5">
            {([["", "전체"], ["webtoon", "웹툰"], ["novel", "웹소설"]] as const).map(([v, label]) => (
              <Chip key={v} on={q.format === v} onClick={() => set({ format: v })}>
                {label} <Count n={v ? forFormat.filter((s) => s.format === v).length : forFormat.length} on={q.format === v} />
              </Chip>
            ))}
          </div>
          <select
            aria-label="장르"
            value={q.genre}
            onChange={(e) => set({ genre: e.target.value })}
            className="h-8 rounded-full border border-line-strong bg-paper-raised px-3 text-[12.5px] text-ink-soft"
          >
            <option value="">장르 전체</option>
            {genres.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
          <Chip on={q.todo} onClick={() => set({ todo: !q.todo })}>
            할 일 있는 작품만
          </Chip>
        </div>
      </div>

      <div className="mt-4 mb-2 flex items-center justify-between text-[12.5px] text-ink-soft">
        <span>
          {filtered ? (
            <>
              작품 {items.length}편 중 <b className="text-ink">{shown.length}편</b>
            </>
          ) : (
            <>작품 {items.length}편</>
          )}
        </span>
        {filtered ? (
          <button type="button" onClick={() => setQ({ ...DEFAULT_QUERY, sort: q.sort, view: q.view })} className="underline underline-offset-4 hover:text-ink">
            조건 지우기
          </button>
        ) : null}
      </div>

      {shown.length === 0 ? (
        <div className="rounded-[var(--radius-card)] border border-dashed border-line-strong px-6 py-10 text-center text-[13px] text-ink-faint">
          조건에 맞는 작품이 없어요.{" "}
          <button type="button" onClick={() => setQ({ ...DEFAULT_QUERY, sort: q.sort, view: q.view })} className="underline underline-offset-4">
            조건 지우기
          </button>
        </div>
      ) : q.view === "grid" ? (
        <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {shown.map((s) => (
            <Tile key={s.id} s={s} now={now} />
          ))}
        </div>
      ) : (
        <div className="overflow-hidden rounded-[var(--radius-card)] border border-line bg-paper-raised">
          <div className="hidden grid-cols-[52px_minmax(0,2.4fr)_88px_76px_minmax(0,1.1fr)_96px_minmax(0,1fr)_72px] gap-x-4 border-b border-line bg-paper-sunk/50 px-4 py-2 text-[11.5px] text-ink-faint md:grid">
            <span />
            <span>작품</span>
            <span>상태</span>
            <span>연재 요일</span>
            <span>진행</span>
            <span>회차</span>
            <span>할 일</span>
            <span className="text-right">최근 작업</span>
          </div>
          <div className="divide-y divide-line">
            {shown.map((s) => (
              <Row key={s.id} s={s} now={now} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

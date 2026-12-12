// 스튜디오 '작품 제작' 목록: 검색·필터·정렬. 서버가 작품마다 요약을 만들고, 화면은 이 함수들로 바로 걸러요.

export const LIST_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type DayKey = (typeof LIST_DAYS)[number];
export const LIST_DAY_LABEL: Record<DayKey, string> = { mon: "월", tue: "화", wed: "수", thu: "목", fri: "금", sat: "토", sun: "일" };

export const LIST_STATUSES = ["planning", "production", "serializing", "hiatus", "completed"] as const;
export type ListStatus = (typeof LIST_STATUSES)[number];

export type SeriesListItem = {
  id: string;
  title: string;
  titleEn: string;
  format: "webtoon" | "novel";
  genre: string;
  /** 태그의 한국어 이름 */
  tags: string[];
  status: ListStatus;
  ageRating: string;
  coverUrl: string;
  scheduleDays: string[];
  isDummy: boolean;
  episodes: number;
  published: number;
  /** 작품 단계(①~) 중 승인한 수 / 전체 */
  stagesDone: number;
  stagesTotal: number;
  /** 검토를 기다리는 결과물 수 (작품 단계 + 회차 단계, 단계마다 가장 최근 것만) */
  review: number;
  failed: number;
  generating: number;
  /** 다음 예약 공개 시각 (ISO) */
  nextPublishAt: string | null;
  updatedAt: string;
  createdAt: string;
};

export const SORTS = {
  updated: "최근 작업 순",
  todo: "할 일 많은 순",
  next: "다음 공개 빠른 순",
  title: "제목 순",
  created: "새로 만든 순",
  episodes: "회차 많은 순",
} as const;
export type SortKey = keyof typeof SORTS;

export type ListView = "list" | "grid";
/** 마지막으로 고른 보기 방식 (주소에 view가 없을 때 써요) */
export const VIEW_COOKIE = "studio_series_view";

export type ListQuery = {
  q: string;
  format: "" | "webtoon" | "novel";
  status: "" | ListStatus;
  /** 요일 하나, 'none'(요일 없음) 또는 전체('') */
  day: "" | DayKey | "none";
  genre: string;
  todo: boolean;
  sort: SortKey;
  view: ListView;
};

export const DEFAULT_QUERY: ListQuery = { q: "", format: "", status: "", day: "", genre: "", todo: false, sort: "updated", view: "list" };

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/** 주소(?q=…&day=sat)를 목록 조건으로. 모르는 값은 기본값으로 둬요 */
export function parseQuery(p: Params): ListQuery {
  const format = one(p.format);
  const status = one(p.status);
  const day = one(p.day);
  const sort = one(p.sort);
  const view = one(p.view);
  return {
    q: one(p.q).slice(0, 80),
    format: format === "webtoon" || format === "novel" ? format : "",
    status: (LIST_STATUSES as readonly string[]).includes(status) ? (status as ListStatus) : "",
    day: (LIST_DAYS as readonly string[]).includes(day) || day === "none" ? (day as DayKey | "none") : "",
    genre: one(p.genre).slice(0, 40),
    todo: one(p.todo) === "1",
    sort: sort in SORTS ? (sort as SortKey) : DEFAULT_QUERY.sort,
    view: view === "grid" ? "grid" : "list",
  };
}

/** 기본값과 다른 조건만 주소에 남겨요 */
export function toSearch(q: ListQuery): string {
  const out = new URLSearchParams();
  if (q.q.trim()) out.set("q", q.q.trim());
  if (q.format) out.set("format", q.format);
  if (q.status) out.set("status", q.status);
  if (q.day) out.set("day", q.day);
  if (q.genre) out.set("genre", q.genre);
  if (q.todo) out.set("todo", "1");
  if (q.sort !== DEFAULT_QUERY.sort) out.set("sort", q.sort);
  if (q.view !== DEFAULT_QUERY.view) out.set("view", q.view);
  const s = out.toString();
  return s ? `?${s}` : "";
}

/** 대표가 손댈 일: 검토 대기 + 실패 */
export const todoCount = (s: SeriesListItem) => s.review + s.failed;

/** 한국 시간 기준 오늘 요일 */
export function todayKey(now: Date = new Date()): DayKey {
  const wd = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "Asia/Seoul" }).format(now).toLowerCase();
  return (LIST_DAYS as readonly string[]).includes(wd) ? (wd as DayKey) : "mon";
}

const norm = (t: string) => t.toLowerCase().replace(/\s+/g, "");

/** 제목(한·영), 장르, 태그에서 찾아요. 띄어쓰기와 대소문자는 무시해요 */
export function matchesText(s: SeriesListItem, q: string): boolean {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean).map(norm);
  if (!words.length) return true;
  const hay = norm([s.title, s.titleEn, s.genre, ...s.tags].join(" "));
  return words.every((w) => hay.includes(w));
}

/** 상태·요일 같은 조건 하나만 빼고 거른 목록 (칩 옆 개수를 셀 때 써요) */
export function applyFilters(items: SeriesListItem[], q: ListQuery, skip?: "status" | "day" | "format"): SeriesListItem[] {
  return items.filter((s) => {
    if (!matchesText(s, q.q)) return false;
    if (skip !== "format" && q.format && s.format !== q.format) return false;
    if (skip !== "status" && q.status && s.status !== q.status) return false;
    if (skip !== "day" && q.day) {
      if (q.day === "none" ? s.scheduleDays.length > 0 : !s.scheduleDays.includes(q.day)) return false;
    }
    if (q.genre && s.genre !== q.genre) return false;
    if (q.todo && todoCount(s) === 0) return false;
    return true;
  });
}

const collator = new Intl.Collator("ko");
const time = (iso: string | null) => (iso ? new Date(iso).getTime() : NaN);

export function sortItems(items: SeriesListItem[], sort: SortKey): SeriesListItem[] {
  const byUpdated = (a: SeriesListItem, b: SeriesListItem) => time(b.updatedAt) - time(a.updatedAt);
  const cmp: Record<SortKey, (a: SeriesListItem, b: SeriesListItem) => number> = {
    updated: byUpdated,
    todo: (a, b) => todoCount(b) - todoCount(a) || b.generating - a.generating || byUpdated(a, b),
    // 예약이 없는 작품은 뒤로
    next: (a, b) => {
      const x = time(a.nextPublishAt);
      const y = time(b.nextPublishAt);
      if (Number.isNaN(x) && Number.isNaN(y)) return byUpdated(a, b);
      if (Number.isNaN(x)) return 1;
      if (Number.isNaN(y)) return -1;
      return x - y;
    },
    title: (a, b) => collator.compare(a.title, b.title),
    created: (a, b) => time(b.createdAt) - time(a.createdAt),
    episodes: (a, b) => b.episodes - a.episodes || byUpdated(a, b),
  };
  return [...items].sort(cmp[sort]);
}

export function listSeries(items: SeriesListItem[], q: ListQuery): SeriesListItem[] {
  return sortItems(applyFilters(items, q), q.sort);
}

/** 위쪽 요약: 오늘 연재, 검토 기다림, 실패 */
export function summary(items: SeriesListItem[], now: Date = new Date()) {
  const today = todayKey(now);
  return {
    today,
    todaySerial: items.filter((s) => s.status === "serializing" && s.scheduleDays.includes(today)).length,
    review: items.filter((s) => s.review > 0).length,
    failed: items.filter((s) => s.failed > 0).length,
    generating: items.filter((s) => s.generating > 0).length,
  };
}

/** 연재 요일 글자: ['mon','thu'] → '월·목' */
export function daysText(days: string[]): string {
  return LIST_DAYS.filter((d) => days.includes(d))
    .map((d) => LIST_DAY_LABEL[d])
    .join("·");
}

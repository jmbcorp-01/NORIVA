import { describe, expect, it } from "vitest";
import { applyFilters, daysText, DEFAULT_QUERY, listSeries, parseQuery, summary, todayKey, toSearch, type SeriesListItem } from "./series-list";

const base: SeriesListItem = {
  id: "x",
  title: "",
  titleEn: "",
  format: "webtoon",
  genre: "로맨스",
  tags: [],
  status: "planning",
  ageRating: "",
  coverUrl: "",
  scheduleDays: [],
  isDummy: false,
  episodes: 0,
  published: 0,
  stagesDone: 0,
  stagesTotal: 6,
  review: 0,
  failed: 0,
  generating: 0,
  nextPublishAt: null,
  updatedAt: "2026-12-01T00:00:00Z",
  createdAt: "2026-11-01T00:00:00Z",
};
const mk = (p: Partial<SeriesListItem>): SeriesListItem => ({ ...base, ...p });

const items = [
  mk({ id: "a", title: "달빛 여우", titleEn: "Moon Fox", status: "serializing", scheduleDays: ["mon", "thu"], episodes: 12, updatedAt: "2026-12-10T00:00:00Z", nextPublishAt: "2026-12-15T00:00:00Z" }),
  mk({ id: "b", title: "가면 무도회", format: "novel", genre: "미스터리·스릴러", tags: ["복수"], status: "production", review: 2, updatedAt: "2026-12-11T00:00:00Z" }),
  mk({ id: "c", title: "나루터 귀신", genre: "오컬트·호러", status: "serializing", scheduleDays: ["sat"], failed: 1, episodes: 30, nextPublishAt: "2026-12-13T00:00:00Z" }),
  mk({ id: "d", title: "봄날의 서점", status: "planning", createdAt: "2026-12-12T00:00:00Z" }),
];
const ids = (l: SeriesListItem[]) => l.map((s) => s.id);

describe("검색", () => {
  it("제목·영어 제목·장르·태그에서 띄어쓰기와 대소문자 없이 찾아요", () => {
    expect(ids(listSeries(items, { ...DEFAULT_QUERY, q: "달빛여우" }))).toEqual(["a"]);
    expect(ids(listSeries(items, { ...DEFAULT_QUERY, q: "moon" }))).toEqual(["a"]);
    expect(ids(listSeries(items, { ...DEFAULT_QUERY, q: "스릴러" }))).toEqual(["b"]);
    expect(ids(listSeries(items, { ...DEFAULT_QUERY, q: "복수" }))).toEqual(["b"]);
    expect(ids(listSeries(items, { ...DEFAULT_QUERY, q: "귀신 오컬트" }))).toEqual(["c"]);
  });
});

describe("거르기", () => {
  it("요일, 요일 없음, 상태, 형식, 할 일", () => {
    expect(ids(listSeries(items, { ...DEFAULT_QUERY, day: "thu" }))).toEqual(["a"]);
    expect(ids(listSeries(items, { ...DEFAULT_QUERY, day: "none", sort: "title" }))).toEqual(["b", "d"]);
    expect(ids(listSeries(items, { ...DEFAULT_QUERY, status: "serializing", sort: "title" }))).toEqual(["c", "a"]);
    expect(ids(listSeries(items, { ...DEFAULT_QUERY, format: "novel" }))).toEqual(["b"]);
    expect(ids(listSeries(items, { ...DEFAULT_QUERY, todo: true, sort: "todo" }))).toEqual(["b", "c"]);
  });
  it("칩 개수는 그 조건만 빼고 세요", () => {
    const q = { ...DEFAULT_QUERY, status: "serializing" as const, day: "sat" as const };
    expect(ids(applyFilters(items, q, "status"))).toEqual(["c"]);
    expect(ids(applyFilters(items, q, "day")).sort()).toEqual(["a", "c"]);
  });
});

describe("정렬", () => {
  it("최근 작업, 제목, 새로 만든, 회차, 다음 공개(예약 없는 작품은 뒤)", () => {
    expect(ids(listSeries(items, DEFAULT_QUERY))).toEqual(["b", "a", "c", "d"]);
    expect(ids(listSeries(items, { ...DEFAULT_QUERY, sort: "title" }))).toEqual(["b", "c", "a", "d"]);
    expect(ids(listSeries(items, { ...DEFAULT_QUERY, sort: "created" }))[0]).toBe("d");
    expect(ids(listSeries(items, { ...DEFAULT_QUERY, sort: "episodes" })).slice(0, 2)).toEqual(["c", "a"]);
    expect(ids(listSeries(items, { ...DEFAULT_QUERY, sort: "next" })).slice(0, 2)).toEqual(["c", "a"]);
  });
});

describe("주소", () => {
  it("기본값은 주소에 남기지 않고, 되읽으면 같은 조건이에요", () => {
    expect(toSearch(DEFAULT_QUERY)).toBe("");
    const q = { ...DEFAULT_QUERY, q: "여우", day: "sat" as const, todo: true, sort: "title" as const, view: "grid" as const };
    const back = parseQuery(Object.fromEntries(new URLSearchParams(toSearch(q).slice(1))));
    expect(back).toEqual(q);
  });
  it("모르는 값은 기본값으로", () => {
    expect(parseQuery({ day: "funday", sort: "x", status: "zzz", format: "comic" })).toEqual(DEFAULT_QUERY);
  });
});

describe("요약과 요일", () => {
  it("오늘은 한국 시간 기준", () => {
    // 2026-12-12 토요일 16:00 UTC = 13일 일요일 01:00 KST
    expect(todayKey(new Date("2026-12-12T16:00:00Z"))).toBe("sun");
    expect(todayKey(new Date("2026-12-12T03:00:00Z"))).toBe("sat");
  });
  it("오늘 연재는 연재 중인 작품만 세요", () => {
    const s = summary(items, new Date("2026-12-12T03:00:00Z"));
    expect(s).toMatchObject({ today: "sat", todaySerial: 1, review: 1, failed: 1 });
  });
  it("요일 글자는 월요일부터", () => {
    expect(daysText(["thu", "mon"])).toBe("월·목");
    expect(daysText([])).toBe("");
  });
});

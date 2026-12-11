import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: vi.fn(), headers: vi.fn() }));
import { cleanTags, GENRES, matchGenre, TAG_KEYS, TAGS } from "./labels";
import { GENRE_MOODS } from "./promo";
import { DEFAULT_GENRE_GUIDELINES } from "../db/seed-data";
import { GENRE_EN, tagLabel } from "./i18n";

describe("장르 목록: 장르마다 필요한 것이 다 있어요", () => {
  it("예고편 분위기, 장르 지침(글·작화)이 모든 장르에 있어요", () => {
    for (const g of GENRES) {
      expect(GENRE_MOODS[g], g).toBeTruthy();
      expect(GENRE_EN[g], g).toBeTruthy();
      const agents = DEFAULT_GENRE_GUIDELINES.filter((d) => d.genre === g).map((d) => d.agent);
      expect(agents, g).toEqual(expect.arrayContaining(["planner", "story", "character", "novelist", "artist"]));
    }
    // 지침이 있는데 목록에 없는 장르도 없어요
    expect(new Set(DEFAULT_GENRE_GUIDELINES.map((d) => d.genre))).toEqual(new Set(GENRES));
  });

  it("소재 발굴 후보에 적힌 장르를 가장 가까운 장르로 골라요", () => {
    expect(matchGenre("사극 로맨스")).toBe("사극 로맨스");
    // '로맨스'보다 긴 '사극 로맨스'를 먼저
    expect(matchGenre("조선 배경 사극 로맨스")).toBe("사극 로맨스");
    expect(matchGenre("로맨스 판타지")).toBe("로맨스 판타지");
    expect(matchGenre("현대 로맨스")).toBe("로맨스");
    expect(matchGenre("힐링 일상물")).toBe("일상·힐링");
    expect(matchGenre("")).toBeUndefined();
  });
});

describe("태그", () => {
  it("아는 key만, 중복 없이, 3개까지 저장해요", () => {
    expect(cleanTags(["regression", "regression", "hack", "villainess", "academy", "school"])).toEqual(["regression", "villainess", "academy"]);
    expect(cleanTags([])).toEqual([]);
  });
  it("태그마다 한국어·영어 이름이 있어요", () => {
    expect(TAG_KEYS.length).toBe(new Set(TAG_KEYS).size);
    for (const t of TAGS) expect(t.ko && t.en && t.hint, t.key).toBeTruthy();
    expect(tagLabel("contract_marriage", "en")).toBe("Contract Marriage");
    expect(tagLabel("contract_marriage", "ko")).toBe("계약결혼");
    expect(tagLabel("unknown", "ko")).toBe("");
  });
});

// 장르별 작가 스타일 개성 카드 (대표 요청 2026-12-12): 모든 장르에 카드가 있고, 작업기와 같은 파일이에요
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AUTHOR_MAX_DRAFT, authorJobCost, authorRunCount, presetByKey, presetsFor } from "./author";
import { GENRES } from "./labels";

describe("작가 스타일 개성 카드", () => {
  it("작업기와 같은 파일이에요", () => {
    const web = readFileSync(resolve(__dirname, "author-presets.json"), "utf8");
    const worker = readFileSync(resolve(__dirname, "../../../worker/noriva_worker/author_presets.json"), "utf8");
    expect(worker).toBe(web);
  });

  it("모든 장르에 카드가 5개 이상이고 key가 겹치지 않아요", () => {
    const keys = new Set<string>();
    for (const g of GENRES) {
      const cards = presetsFor(g);
      expect(cards.length).toBeGreaterThanOrEqual(5);
      for (const c of cards) {
        expect(c.name && c.pitch && c.hint).toBeTruthy();
        expect(keys.has(c.key)).toBe(false);
        keys.add(c.key);
        expect(presetByKey(c.key)).toEqual(c);
      }
    }
    // 목록에 없는 장르는 공통 카드
    expect(presetsFor("우주 SF")[0].key).toBe("gen-classic");
  });

  it("후보 수와 예상 비용", () => {
    expect(authorRunCount(0, false)).toBe(3);
    expect(authorRunCount(2, false)).toBe(2);
    expect(authorRunCount(5, true)).toBe(5);
    expect(authorRunCount(4, false, AUTHOR_MAX_DRAFT - 2)).toBe(2);
    expect(authorRunCount(1, false, AUTHOR_MAX_DRAFT)).toBe(0);
    expect(authorJobCost(3)).toBe("약 $0.20~0.29");
    expect(authorJobCost(5)).toBe("약 $0.30~0.43");
  });
});

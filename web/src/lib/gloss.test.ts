import { describe, expect, it } from "vitest";
import type { SeriesBrief } from "@/db/schema";
import { applyGlossEdit, glossRows, seriesGloss } from "./gloss";

const base = { tone: "", ageRating: "15", audience: "", memo: "메모", voice: { style: "", level: 3, glossary: [{ term: "지게", meaning: "짐 도구" }], glossaryAutoSeen: ["지게"] } } as SeriesBrief;

describe("단어 풀이 편집", () => {
  it("추가·수정은 작품 풀이에 들어가고 다른 설정은 그대로", () => {
    const a = applyGlossEdit(base, { op: "save", term: " 쎄빠지게 ", meaning: "몹시 힘들게" });
    expect(seriesGloss(a).glossary.map((g) => g.term)).toEqual(["지게", "쎄빠지게"]);
    expect(a.memo).toBe("메모");
    expect(a.voice?.glossaryAutoSeen).toEqual(["지게"]);
    expect(seriesGloss(applyGlossEdit(a, { op: "save", term: "지게", meaning: "새 뜻" })).glossary[0]).toEqual({ term: "지게", meaning: "새 뜻" });
    expect(() => applyGlossEdit(base, { op: "save", term: "지", meaning: "x" })).toThrow();
    expect(() => applyGlossEdit(base, { op: "save", term: "지게", meaning: " " })).toThrow();
  });
  it("지우면 안 보이고, 되돌리면 적어 둔 뜻까지 돌아와요", () => {
    const h = applyGlossEdit(base, { op: "hide", term: "지게" });
    expect(glossRows("지게를 졌다.", h, null)).toEqual([]);
    expect(seriesGloss(applyGlossEdit(h, { op: "restore", term: "지게" }))).toEqual({ glossary: [{ term: "지게", meaning: "짐 도구" }], glossHidden: [] });
  });
  it("기본 사전 말도 이 작품에서만 지우거나 뜻을 바꿔요", () => {
    const text = "포도청 앞이다.";
    expect(glossRows(text, base, null)[0]).toMatchObject({ term: "포도청", source: "lexicon" });
    const h = applyGlossEdit(base, { op: "hide", term: "포도청" });
    expect(glossRows(text, h, null)).toEqual([]);
    const s = applyGlossEdit(h, { op: "save", term: "포도청", meaning: "옛날 경찰서" });
    expect(glossRows(text, s, null)).toMatchObject([{ meaning: "옛날 경찰서", source: "series" }]);
  });
  it("문체 프로필이 없는 작품에도 넣을 수 있어요 (프로필을 새로 만들지 않아요)", () => {
    const b = applyGlossEdit({ tone: "", ageRating: "15", audience: "", memo: "" }, { op: "save", term: "쎄빠지게", meaning: "몹시" });
    expect(b.voice).toBeUndefined();
    expect(seriesGloss(b).glossary).toHaveLength(1);
  });
});

import { describe, expect, it } from "vitest";
import { authorOf, authorSummary, cleanAuthor, cleanMetrics, matchTone, METRIC_DEFAULTS } from "./author";

describe("작가 스타일 설계서", () => {
  it("이름이 없으면 설계서가 없어요 (예전처럼 만들어요)", () => {
    expect(cleanAuthor({ pov: "first" })).toBeNull();
    expect(cleanAuthor({ name: "   " })).toBeNull();
  });

  it("모르는 값은 기본값, 숫자는 범위 안으로", () => {
    const a = cleanAuthor({ name: " 담담한   관찰자 ", pov: "x", tense: "y", signatures: "하나\n- 둘\n하나", metrics: { avg_lo: 90, avg_hi: "5", short_max: 500, para_lo: 2.345 } })!;
    expect(a.name).toBe("담담한 관찰자");
    expect(a.pov).toBe("third");
    expect(a.tense).toBe("past");
    expect(a.signatures).toEqual(["하나", "둘"]);
    expect(a.metrics.avg_lo).toBeLessThanOrEqual(a.metrics.avg_hi);
    expect(a.metrics.short_max).toBe(95);
    expect(a.metrics.para_lo).toBe(2.3);
  });

  it("빈 숫자 칸은 기본값", () => {
    expect(cleanMetrics({ avg_lo: "", past_max: undefined })).toEqual(METRIC_DEFAULTS);
  });

  it("웹툰에는 작가 스타일을 쓰지 않아요", () => {
    const brief = { tone: "", ageRating: "15" as const, audience: "", memo: "", authorStyle: cleanAuthor({ name: "a" })! };
    expect(authorOf(brief, "webtoon")).toBeNull();
    expect(authorOf(brief, "novel")?.name).toBe("a");
  });

  it("요약과 점수 구간", () => {
    const a = cleanAuthor({ name: "a", pov: "first", tense: "present" })!;
    expect(authorSummary(a)).toContain("1인칭 · 현재형");
    expect(matchTone(90)).toBe("good");
    expect(matchTone(75)).toBe("mid");
    expect(matchTone(60)).toBe("low");
  });
});

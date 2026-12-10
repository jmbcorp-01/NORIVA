import { describe, expect, it } from "vitest";
import { placeGloss } from "./gloss-layer";

const word = (left: number, top: number, width = 40) => ({ left, right: left + width, top, bottom: top + 24 });

describe("어휘 풀이 말풍선 자리", () => {
  it("줄 맨 왼쪽 말을 눌러도 말풍선이 화면 밖으로 나가지 않고, 화살표는 그 말을 가리켜요", () => {
    const p = placeGloss(word(16, 400), 300, 80, 360, 740);
    expect(p.left).toBeGreaterThanOrEqual(12);
    expect(p.left + 300).toBeLessThanOrEqual(360 - 12);
    expect(p.left + p.arrow).toBeCloseTo(36); // 말 가운데
    expect(p.below).toBe(false);
    expect(p.top).toBe(400 - 10 - 80);
  });

  it("줄 맨 오른쪽 말도 화면 안에 둬요", () => {
    const p = placeGloss(word(300, 400), 300, 80, 360, 740);
    expect(p.left + 300).toBeLessThanOrEqual(348);
    expect(p.left + p.arrow).toBeCloseTo(320);
  });

  it("화면 위쪽 말은 아래로 띄워요", () => {
    const p = placeGloss(word(160, 60), 200, 80, 360, 740);
    expect(p.below).toBe(true);
    expect(p.top).toBe(60 + 24 + 10);
  });

  it("말풍선이 화면보다 넓어도 왼쪽 끝은 보여요", () => {
    const p = placeGloss(word(16, 400), 400, 80, 320, 740);
    expect(p.left).toBe(12);
  });
});

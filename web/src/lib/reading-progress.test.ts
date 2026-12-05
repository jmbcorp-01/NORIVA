import { describe, expect, it } from "vitest";
import { seenEnough, SEEN_THRESHOLDS } from "./reading-progress";

describe("읽은 위치 규칙", () => {
  it("보통 컷은 절반이 보이면 봤다고 쳐요", () => {
    expect(seenEnough(300, 600, 800)).toBe(true);
    expect(seenEnough(299, 600, 800)).toBe(false);
  });
  it("화면보다 훨씬 긴 세로 컷도 화면 절반을 채우면 봤다고 쳐요 (예전에는 영영 안 셌어요)", () => {
    // 컷 3000px, 화면 800px: 컷의 절반(1500px)은 한꺼번에 보일 수 없어요
    expect(seenEnough(800, 3000, 800)).toBe(true);
    expect(seenEnough(400, 3000, 800)).toBe(true);
    expect(seenEnough(399, 3000, 800)).toBe(false);
  });
  it("크기가 없으면 세지 않아요", () => {
    expect(seenEnough(0, 0, 800)).toBe(false);
  });
  it("관찰 단계가 0부터 1까지 촘촘해요", () => {
    expect(SEEN_THRESHOLDS[0]).toBe(0);
    expect(SEEN_THRESHOLDS.at(-1)).toBe(1);
    expect(SEEN_THRESHOLDS.length).toBeGreaterThan(10);
  });
});

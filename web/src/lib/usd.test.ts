import { describe, expect, it } from "vitest";
import { usdCents } from "./usd";

describe("판매 관리 달러 가격", () => {
  it("달러를 센트로 바꿔요", () => {
    expect(usdCents("3.99")).toBe(399);
    expect(usdCents("$22.99")).toBe(2299);
    expect(usdCents("7.5")).toBe(750);
    expect(usdCents("4")).toBe(400);
    expect(usdCents("0.29")).toBe(29);
  });
  it("비었으면 0(웹 판매 안 함), 형식이 틀리면 -1", () => {
    expect(usdCents("")).toBe(0);
    expect(usdCents(null)).toBe(0);
    expect(usdCents("3.999")).toBe(-1);
    expect(usdCents("abc")).toBe(-1);
    expect(usdCents("-1")).toBe(-1);
  });
});

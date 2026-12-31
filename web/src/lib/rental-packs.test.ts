import { describe, expect, it } from "vitest";
import { packWarning, parsePacks, rentalLeft } from "./rental-packs";

describe("대여권 가격", () => {
  it("정하지 않았거나 이상한 값이면 처음 가격", () => {
    expect(parsePacks(new Map()).map((p) => p.price)).toEqual([15, 55, 105]);
    expect(parsePacks(new Map([["rental_price_1", "20"], ["rental_price_5", "0"], ["rental_price_10", "abc"]])).map((p) => p.price)).toEqual([20, 55, 105]);
  });
  it("많이 사는데 한 장 값이 비싸지면 알려요", () => {
    expect(packWarning(parsePacks(new Map()))).toBeNull();
    expect(packWarning([{ size: 1, price: 10 }, { size: 5, price: 55 }, { size: 10, price: 100 }])).toContain("5회권");
  });
  it("남은 시간", () => {
    const now = new Date("2026-12-31T00:00:00Z");
    expect(rentalLeft(new Date(now.getTime() + 24 * 3600_000), now)).toEqual({ h: 24, m: 0 });
    expect(rentalLeft(new Date(now.getTime() + 61_000), now)).toEqual({ h: 0, m: 2 });
    expect(rentalLeft(new Date(now.getTime() - 1), now)).toEqual({ h: 0, m: 0 });
  });
});

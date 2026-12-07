import { describe, expect, it } from "vitest";
import { cleanStoreUrl, passOnSale, resolveWebPayMode } from "./web-pay-mode-rules";

describe("웹 결제 방식", () => {
  it("값이 없거나 Creem 키가 없으면 앱으로 안내해요", () => {
    expect(resolveWebPayMode(null, true)).toBe("app");
    expect(resolveWebPayMode("app", true)).toBe("app");
    expect(resolveWebPayMode("creem", false)).toBe("app");
    expect(resolveWebPayMode("creem", true)).toBe("creem");
  });

  it("앱 안에서는 웹 Creem 패스를 팔지 않아요 (시험 결제 서버만 예외)", () => {
    expect(passOnSale({ app: true, mode: "creem", testPayments: false })).toBe(false);
    expect(passOnSale({ app: false, mode: "creem", testPayments: false })).toBe(true);
    expect(passOnSale({ app: false, mode: "app", testPayments: false })).toBe(false);
    expect(passOnSale({ app: true, mode: "app", testPayments: true })).toBe(true);
  });

  it("스토어 주소는 https만 받아요", () => {
    expect(cleanStoreUrl(" https://play.google.com/store/apps/details?id=kr.noriva.app ")).toBe("https://play.google.com/store/apps/details?id=kr.noriva.app");
    expect(cleanStoreUrl("http://example.com")).toBe("");
    expect(cleanStoreUrl("javascript:alert(1)")).toBe("");
    expect(cleanStoreUrl("")).toBe("");
    expect(cleanStoreUrl(undefined)).toBe("");
  });
});

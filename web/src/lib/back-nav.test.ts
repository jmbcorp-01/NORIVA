import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: vi.fn(), headers: vi.fn() }));
import { DICT } from "./i18n";
import { backAction, lastBrowsePath, noteBrowsePath, pageTitle, showBack, subTitleKey, viewerBackAction } from "./back-nav";

describe("뒤로 가기", () => {
  it("탭 첫 화면은 큰 머리막대, 그 밖은 안쪽 화면", () => {
    for (const p of ["/", "/explore", "/library", "/me", "/me/"]) expect(showBack(p)).toBe(false);
    for (const p of ["/series/abc", "/coins", "/login", "/legal/terms", "/me/account", "/notifications"]) expect(showBack(p)).toBe(true);
  });
  it("안쪽 화면 이름: 긴 주소부터 맞추고, 모든 키가 두 언어 사전에 있어요", () => {
    expect(subTitleKey("/coins/checkout/abc")).toBe("checkoutTitle");
    expect(subTitleKey("/coins")).toBe("coins");
    expect(subTitleKey("/me/notifications")).toBe("notifSettings");
    expect(subTitleKey("/notifications")).toBe("notifications");
    expect(subTitleKey("/notices/12")).toBe("noticesTitle");
    expect(subTitleKey("/coinsx")).toBeNull();
    expect(subTitleKey("/series/abc")).toBeNull();
    for (const p of ["/coins/checkout/1", "/coins", "/me/account", "/me/purchases", "/me/coins", "/me/payments", "/me/notifications", "/notifications", "/notices", "/search", "/support", "/report", "/login", "/signup", "/pass", "/account-deletion", "/legal/business"]) {
      const k = subTitleKey(p)!;
      for (const loc of ["ko", "en"] as const) expect(typeof (DICT[loc] as Record<string, unknown>)[k], `${loc}.${k}`).toBe("string");
    }
  });
  it("문서 제목에서 사이트 이름을 떼요", () => {
    expect(pageTitle("구미호뎐 · NORIVA")).toBe("구미호뎐");
    expect(pageTitle("NORIVA")).toBe("");
  });
  it("안드로이드 뒤로 버튼: 이전 화면 → 홈 → 앱 닫기", () => {
    expect(backAction(true, "/series/abc")).toBe("back");
    expect(backAction(false, "/series/abc")).toBe("home");
    expect(backAction(false, "/")).toBe("exit");
  });
});

describe("회차 화면에서 작품 상세로 돌아가기", () => {
  it("바로 앞이 그 작품 상세면 기록을 되돌려요 (상세 → 회차 → 상세 반복을 막아요)", () => {
    expect(viewerBackAction("/series/abc", "/series/abc")).toBe("back");
    expect(viewerBackAction("/series/abc", "/series/abc/")).toBe("back");
  });
  it("다른 곳에서 왔거나 모르면 회차 자리를 상세로 바꿔요", () => {
    expect(viewerBackAction(null, "/series/abc")).toBe("replace");
    expect(viewerBackAction("/", "/series/abc")).toBe("replace");
    expect(viewerBackAction("/library", "/series/abc")).toBe("replace");
    expect(viewerBackAction("/series/other", "/series/abc")).toBe("replace");
  });
  it("머리막대 화면을 지날 때마다 마지막 화면을 기억해요", () => {
    noteBrowsePath("/");
    noteBrowsePath("/series/abc/");
    expect(lastBrowsePath()).toBe("/series/abc");
    expect(viewerBackAction(lastBrowsePath(), "/series/abc")).toBe("back");
  });
});

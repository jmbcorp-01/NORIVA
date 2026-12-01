import { describe, expect, it } from "vitest";
import { backAction, showBack } from "./back-nav";

describe("뒤로 가기", () => {
  it("탭 첫 화면에서는 버튼을 숨기고 그 밖에서는 보여요", () => {
    for (const p of ["/", "/explore", "/library", "/me", "/me/"]) expect(showBack(p)).toBe(false);
    for (const p of ["/series/abc", "/coins", "/login", "/legal/terms", "/me/settings", "/notifications"]) expect(showBack(p)).toBe(true);
  });
  it("안드로이드 뒤로 버튼: 이전 화면 → 홈 → 앱 닫기", () => {
    expect(backAction(true, "/series/abc")).toBe("back");
    expect(backAction(false, "/series/abc")).toBe("home");
    expect(backAction(false, "/")).toBe("exit");
  });
});

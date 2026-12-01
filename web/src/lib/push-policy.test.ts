import { describe, expect, it } from "vitest";
import { isNightKst, pushDecision, pushText } from "./push-policy";

const kst = (h: number) => new Date(Date.UTC(2026, 11, 1, (h - 9 + 24) % 24, 0));
const none = { marketingAgreedAt: null, nightPushAgreedAt: null };
const all = { marketingAgreedAt: new Date(), nightPushAgreedAt: new Date() };

describe("푸시 보내는 규칙", () => {
  it("한국 시간 밤 9시~아침 8시는 야간", () => {
    expect(isNightKst(kst(20))).toBe(false);
    expect(isNightKst(kst(21))).toBe(true);
    expect(isNightKst(kst(3))).toBe(true);
    expect(isNightKst(kst(8))).toBe(false);
  });
  it("새 회차 알림은 낮에는 보내고, 야간 동의가 없으면 밤에는 미룸", () => {
    expect(pushDecision("new_episode", none, kst(12))).toBe("send");
    expect(pushDecision("new_episode", none, kst(22))).toBe("hold");
    expect(pushDecision("new_episode", all, kst(22))).toBe("send");
  });
  it("광고성 알림은 수신 동의가 없으면 보내지 않음", () => {
    expect(pushDecision("event", none, kst(12))).toBe("skip");
    expect(pushDecision("event", { ...all, nightPushAgreedAt: null }, kst(23))).toBe("hold");
    expect(pushDecision("event", all, kst(12))).toBe("send");
  });
  it("광고성 알림은 (광고) 표시와 수신 거부 방법을 붙임", () => {
    const t = pushText("event", "이번 주 등불 2배", "");
    expect(t.title).toBe("(광고) 이번 주 등불 2배");
    expect(t.body).toContain("수신 거부");
    expect(pushText("new_episode", "3화가 올라왔어요", "제목")).toEqual({ title: "3화가 올라왔어요", body: "제목" });
  });
});

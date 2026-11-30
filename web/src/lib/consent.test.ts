import { describe, expect, it } from "vitest";
import { consentRows, needsConsent, parseConsent, TERMS_VERSION } from "./consent";

const form = (v: Record<string, string>) => (n: string) => v[n] ?? null;

describe("가입 동의", () => {
  it("필수 3개가 모두 있어야 통과해요", () => {
    expect(parseConsent(form({ age14: "on", terms: "on" }))).toEqual({ ok: false, missing: ["privacy"] });
    expect(parseConsent(form({}))).toEqual({ ok: false, missing: ["age14", "terms", "privacy"] });
    const r = parseConsent(form({ age14: "on", terms: "on", privacy: "on" }));
    expect(r.ok && r.choice).toEqual({ age14: true, terms: true, privacy: true, marketing: false, nightPush: false });
  });

  it("야간 알림은 광고성 정보 수신에 동의해야만 켜져요", () => {
    const base = { age14: "on", terms: "on", privacy: "on" };
    const a = parseConsent(form({ ...base, nightPush: "on" }));
    expect(a.ok && a.choice.nightPush).toBe(false);
    const b = parseConsent(form({ ...base, marketing: "on", nightPush: "on" }));
    expect(b.ok && b.choice).toMatchObject({ marketing: true, nightPush: true });
  });

  it("동의 기록은 선택 항목의 거절도 남겨요", () => {
    const rows = consentRows({ age14: true, terms: true, privacy: true, marketing: false, nightPush: false });
    expect(rows).toHaveLength(5);
    expect(rows.find((r) => r.kind === "marketing")).toEqual({ kind: "marketing", agreed: false });
  });

  it("동의하지 않았거나 약관 버전이 바뀌면 다시 물어요", () => {
    expect(needsConsent({ termsVersion: null, termsAgreedAt: null })).toBe(true);
    expect(needsConsent({ termsVersion: "old", termsAgreedAt: new Date() })).toBe(true);
    expect(needsConsent({ termsVersion: TERMS_VERSION, termsAgreedAt: new Date() })).toBe(false);
  });
});

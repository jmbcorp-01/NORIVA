import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { challengeOk, isChallenge } from "./app-login-core";

const verifier = "v".repeat(20) + "abcdefghijklmnopqrstuvwxyz";
const challenge = createHash("sha256").update(verifier).digest("base64url");

describe("앱 로그인 넘겨주기 확인값", () => {
  it("로그인을 시작한 앱의 확인값이면 통과", () => {
    expect(isChallenge(challenge)).toBe(true);
    expect(challengeOk(verifier, challenge)).toBe(true);
  });
  it("코드를 가로챈 다른 앱은 확인값이 없어서 실패", () => {
    expect(challengeOk("x".repeat(46), challenge)).toBe(false);
    expect(challengeOk("", challenge)).toBe(false);
  });
  it("형식이 이상한 값은 받지 않음", () => {
    expect(isChallenge("short")).toBe(false);
    expect(isChallenge(null)).toBe(false);
    expect(challengeOk(verifier, "nope")).toBe(false);
  });
});

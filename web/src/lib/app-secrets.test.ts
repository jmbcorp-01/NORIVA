import { describe, expect, it } from "vitest";
import { applyAppSecrets } from "./app-secrets";

describe("비밀 값 묶음", () => {
  it("빈 값과 이미 있는 값은 건드리지 않고 나머지만 넣어요", () => {
    const env: Record<string, string | undefined> = { APP_SECRETS: JSON.stringify({ TOSS_SECRET_KEY: "s", SUPPORT_EMAIL: "", SESSION_SECRET: "new", bad_key: "x" }), SESSION_SECRET: "old" };
    expect(applyAppSecrets(env)).toBe(1);
    expect(env.TOSS_SECRET_KEY).toBe("s");
    expect(env.SESSION_SECRET).toBe("old");
    expect(env.SUPPORT_EMAIL).toBeUndefined();
    expect(env.bad_key).toBeUndefined();
  });
  it("JSON이 아니면 아무것도 하지 않아요", () => {
    expect(applyAppSecrets({ APP_SECRETS: "nope" })).toBe(0);
  });
});

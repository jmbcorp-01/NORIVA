import { beforeAll, describe, expect, it } from "vitest";
import { seal, unseal } from "./secret-box";

beforeAll(() => {
  process.env.SESSION_SECRET = "y".repeat(40);
});

describe("비밀 상자", () => {
  it("넣은 값을 그대로 꺼내고, 매번 다르게 잠가요", () => {
    const a = seal("refresh-token");
    expect(unseal(a)).toBe("refresh-token");
    expect(seal("refresh-token")).not.toBe(a);
  });
  it("고친 값이나 다른 키로는 열리지 않아요", () => {
    const a = seal("x");
    expect(unseal(a.slice(0, -2) + "AA")).toBeNull();
    process.env.SESSION_SECRET = "z".repeat(40);
    expect(unseal(a)).toBeNull();
    expect(unseal("nope")).toBeNull();
  });
});

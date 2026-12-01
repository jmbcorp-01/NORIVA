import { afterEach, describe, expect, it } from "vitest";
import { redirectBase } from "./site-url";

describe("redirectBase", () => {
  const old = process.env.APP_URL;
  afterEach(() => {
    if (old === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = old;
  });

  it("서비스 주소가 있으면 내부 주소 대신 서비스 주소로 보내요", () => {
    process.env.APP_URL = "https://k-noriva.com/";
    expect(new URL("/login?error=x", redirectBase("http://0.0.0.0:3000/auth/kakao/callback?code=1")).href).toBe(
      "https://k-noriva.com/login?error=x",
    );
  });

  it("서비스 주소가 없으면(내 컴퓨터) 요청 주소를 써요", () => {
    delete process.env.APP_URL;
    expect(new URL("/coins", redirectBase("http://localhost:3100/auth/dev")).href).toBe("http://localhost:3100/coins");
  });
});

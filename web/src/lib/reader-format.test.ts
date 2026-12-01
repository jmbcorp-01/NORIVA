import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, FORMAT_ORDER, formatParam, parseFormat, withFormat } from "./reader-format";

describe("웹툰 | 웹소설 탭", () => {
  it("웹소설이 기본이고 탭에서도 먼저 나와요", () => {
    expect(DEFAULT_FORMAT).toBe("novel");
    expect(FORMAT_ORDER[0]).toBe("novel");
    expect(parseFormat(undefined)).toBe("novel");
    expect(parseFormat("이상한값")).toBe("novel");
  });
  it("웹툰은 ?f=webtoon, 예전 링크 ?f=novel도 그대로 돼요", () => {
    expect(parseFormat("webtoon")).toBe("webtoon");
    expect(parseFormat("novel")).toBe("novel");
    expect(formatParam("novel")).toBeUndefined();
    expect(formatParam("webtoon")).toBe("webtoon");
  });
  it("탐색 주소에 형식 붙이기", () => {
    expect(withFormat("/explore?root=myth", "webtoon")).toBe("/explore?root=myth&f=webtoon");
    expect(withFormat("/explore?root=myth", "novel")).toBe("/explore?root=myth");
    expect(withFormat("/explore", "webtoon")).toBe("/explore?f=webtoon");
  });
});

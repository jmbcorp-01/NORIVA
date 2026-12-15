import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, FORMAT_ORDER, formatParam, parseFormat, readerFormats, withFormat } from "./reader-format";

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

describe("독자 화면에 웹툰 숨기기 (스튜디오 설정)", () => {
  it("웹툰을 켜면 두 형식, 끄면 웹소설만", () => {
    expect(readerFormats(true)).toEqual(["novel", "webtoon"]);
    expect(readerFormats(false)).toEqual(["novel"]);
  });
  it("웹툰을 숨기면 ?f=webtoon 주소도 웹소설로 열려요", () => {
    const off = readerFormats(false);
    expect(parseFormat("webtoon", off)).toBe("novel");
    expect(parseFormat(undefined, off)).toBe("novel");
    expect(parseFormat("novel", off)).toBe("novel");
    expect(parseFormat("webtoon", readerFormats(true))).toBe("webtoon");
  });
});

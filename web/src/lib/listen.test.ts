import { describe, expect, it } from "vitest";
import { SCENE_BREAK } from "./novel-text";
import { clampRate, endNotice, episodeHeading, itemIndexForPara, listenItems, listenNextFrom, MAX_CHUNK, nextRate, parseListenPrefs, splitForSpeech } from "./listen";

describe("웹소설 듣기: 글 나누기", () => {
  it("짧은 문장은 붙이고, 길면 문장에서 끊어요", () => {
    const a = "가".repeat(100) + ".";
    const b = "나".repeat(100) + "!";
    const c = "다".repeat(100) + "?";
    const out = splitForSpeech(`${a} ${b} ${c}`);
    expect(out).toEqual([`${a} ${b}`, c]);
    expect(out.every((x) => x.length <= MAX_CHUNK)).toBe(true);
  });

  it("따옴표로 끝나는 문장도 문장 끝으로 봐요", () => {
    expect(splitForSpeech(`"일곱이네." 노인이 말했다.`, 10)).toEqual([`"일곱이네."`, "노인이 말했다."]);
  });

  it("마침표 없는 아주 긴 문장은 쉼표·띄어쓰기에서 잘라요 (글자는 하나도 빠지지 않아요)", () => {
    const long = Array.from({ length: 80 }, (_, i) => `낱말${i}`).join(" ");
    const out = splitForSpeech(long, 50);
    expect(out.every((x) => x.length <= 50)).toBe(true);
    expect(out.join(" ").replace(/\s+/g, "")).toBe(long.replace(/\s+/g, ""));
  });

  it("회차 안내를 맨 앞에 넣고, 장면 바꿈은 읽지 않되 문단 번호는 뷰어와 맞춰요", () => {
    const items = listenItems(["첫 문단.", SCENE_BREAK, "셋째 문단."], "12화. 상여 소리.");
    expect(items).toEqual([
      { text: "12화. 상여 소리.", para: 0 },
      { text: "첫 문단.", para: 1 },
      { text: "셋째 문단.", para: 3 },
    ]);
    expect(itemIndexForPara(items, 2)).toBe(2);
    expect(itemIndexForPara(items, 1)).toBe(0);
    expect(itemIndexForPara(items, 99)).toBe(0);
  });

  it("회차 안내 말", () => {
    expect(episodeHeading("ko", 12, "상여 소리")).toBe("12화. 상여 소리.");
    expect(episodeHeading("en", 3, "")).toBe("Episode 3.");
  });
});

describe("웹소설 듣기: 회차가 끝나면", () => {
  it("무료·소장·패스 회차는 이어 듣고, 잠긴 회차는 값을 알려 주고 멈춰요", () => {
    expect(listenNextFrom(13, { kind: "free" })).toEqual({ kind: "continue", ep: 13 });
    expect(listenNextFrom(13, { kind: "owned" })).toEqual({ kind: "continue", ep: 13 });
    expect(listenNextFrom(13, { kind: "pass" })).toEqual({ kind: "continue", ep: 13 });
    expect(listenNextFrom(13, { kind: "locked", price: 3, waitFree: "off", waitFreeAt: null, early: false, rental: false })).toEqual({ kind: "locked", ep: 13, price: 3 });
    expect(listenNextFrom(null, null)).toEqual({ kind: "end" });
  });

  it("등불이 필요한 회차는 소리로 휴대폰에서 열라고 안내해요 (소리·안경으로는 결제하지 않아요)", () => {
    expect(endNotice({ kind: "locked", ep: 13, price: 3 }, "ko")).toBe("다음 13화는 등불 3개가 있어야 열려요. 휴대폰 화면에서 열어 주세요.");
    expect(endNotice({ kind: "locked", ep: 13, price: 1 }, "en")).toContain("1 lantern.");
    expect(endNotice({ kind: "continue", ep: 13 }, "ko")).toBeNull();
    expect(endNotice({ kind: "end" }, "ko")).toContain("마지막 회차");
  });
});

describe("웹소설 듣기: 설정", () => {
  it("속도는 0.8 → 1 → 1.2 → 1.5 → 2 → 0.8 순서로 바뀌어요", () => {
    expect(nextRate(1)).toBe(1.2);
    expect(nextRate(2)).toBe(0.8);
    expect(nextRate(1.1)).toBe(1.5);
    expect(clampRate(9)).toBe(2);
    expect(clampRate("x")).toBe(1);
  });

  it("저장된 설정이 깨져 있어도 기본값으로 써요", () => {
    expect(parseListenPrefs("{bad")).toEqual({ rate: 1, autoNext: true });
    expect(parseListenPrefs(JSON.stringify({ rate: 1.5, autoNext: false }))).toEqual({ rate: 1.5, autoNext: false });
    expect(parseListenPrefs(null)).toEqual({ rate: 1, autoNext: true });
  });
});

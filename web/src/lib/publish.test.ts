import { describe, expect, it } from "vitest";
import { panelLines, PublishError, publishTime, snapshotChanges, toPublishedPanels } from "./publish";

const body = {
  kind: "lettered",
  panels: [
    {
      index: 1,
      image: "series/a/ep001/art/x/001-1.png",
      gap_before: "long",
      bubbles: [{ shape: "speech", text: { ko: "왜 안 녹아?", en: "Why won't it melt?" }, box: { x: 1, y: 2, w: 30, h: 10 }, tail: null }],
      sfx: { text: { ko: "사각", en: "" }, x: 50, y: 50, size: 10, angle: 0 },
    },
    { index: 2, image: "k2.png", gap_before: "weird", bubbles: [], sfx: null },
  ],
};

describe("toPublishedPanels", () => {
  it("언어별 글자만 남기고 위치는 그대로 써요", () => {
    const ko = toPublishedPanels(body, "ko");
    const en = toPublishedPanels(body, "en");
    expect(ko[0].bubbles[0].text).toBe("왜 안 녹아?");
    expect(en[0].bubbles[0].text).toBe("Why won't it melt?");
    expect(en[0].bubbles[0].box).toEqual(ko[0].bubbles[0].box);
  });
  it("영어 효과음이 없으면 한국어 효과음을 써요", () => {
    expect(toPublishedPanels(body, "en")[0].sfx?.text).toBe("사각");
  });
  it("모르는 여백 값은 보통으로", () => {
    expect(toPublishedPanels(body, "ko")[1].gapBefore).toBe("normal");
  });
  it("번역이 빠진 대사가 있으면 공개하지 않아요", () => {
    const broken = structuredClone(body);
    broken.panels[0].bubbles[0].text.en = " ";
    expect(() => toPublishedPanels(broken, "en")).toThrow(PublishError);
  });
  it("말풍선 결과가 아니면 거절", () => {
    expect(() => toPublishedPanels({ kind: "art", panels: [] }, "ko")).toThrow(PublishError);
  });
});

describe("이어지는 긴 세로 컷", () => {
  it("겹침 정보가 맞으면 여백 없이 잇고, 이상하면 따로 보여요", async () => {
    const { toPublishedPanels, joinStyles } = await import("./publish");
    const body = {
      kind: "lettered",
      panels: [
        { index: 1, image: "a.png", gap_before: "long", bubbles: [], sfx: null },
        { index: 2, image: "b.png", gap_before: "normal", join: { prev: 1, overlap: 0.25, margin: 33.3 }, bubbles: [], sfx: null },
        { index: 3, image: "c.png", gap_before: "none", join: { overlap: 0.9, margin: 200 }, bubbles: [], sfx: null },
      ],
    };
    const out = toPublishedPanels(body, "ko");
    expect(out[1].gapBefore).toBe("none");
    expect(out[1].join).toEqual({ overlap: 0.25, margin: 33.3 });
    expect(out[2].join).toBeUndefined();
    const js = joinStyles(out[1].join);
    expect(js.figure).toEqual({ marginTop: "-33.3%" });
    expect(js.img?.maskImage).toContain("#000 25%");
    expect(joinStyles(undefined).figure).toBeUndefined();
  });
});

describe("효과 레이어 공개본", () => {
  it("아는 효과만 옮겨요", async () => {
    const { toPublishedPanels } = await import("./publish");
    const out = toPublishedPanels(
      { kind: "lettered", panels: [{ index: 1, image: "a", effect: "focus", bubbles: [], sfx: null }, { index: 2, image: "b", effect: "glitter", bubbles: [], sfx: null }] },
      "ko",
    );
    expect(out[0].effect).toBe("focus");
    expect(out[1].effect).toBeUndefined();
  });
});

describe("publishTime", () => {
  const now = new Date("2026-12-13T05:00:00Z");
  const first = new Date("2026-12-01T03:00:00Z");
  it("이미 공개한 회차를 다시 만들면 원래 공개 시각을 그대로 둬요", () => {
    expect(publishTime({ status: "published", publishAt: first }, undefined, now)).toEqual({ when: first, republish: true });
  });
  it("예약 공개한 회차도 예약 시각을 그대로 둬요", () => {
    const later = new Date("2026-12-20T00:00:00Z");
    expect(publishTime({ status: "scheduled", publishAt: later }, undefined, now)).toEqual({ when: later, republish: true });
  });
  it("처음 공개는 지금", () => {
    expect(publishTime({ status: "approved", publishAt: null }, undefined, now)).toEqual({ when: now, republish: false });
  });
  it("비공개했다가 다시 공개하면 지금", () => {
    expect(publishTime({ status: "approved", publishAt: first }, undefined, now)).toEqual({ when: now, republish: false });
  });
  it("시각을 직접 적으면 그 시각", () => {
    const at = new Date("2026-12-14T00:00:00Z");
    expect(publishTime({ status: "published", publishAt: first }, at, now)).toEqual({ when: at, republish: false });
  });
});

describe("공개본 수정 이력", () => {
  const panel = (index: number, texts: string[], sfx?: string) => ({
    index,
    image: "k",
    gapBefore: "normal" as const,
    bubbles: texts.map((text) => ({ shape: "speech" as const, text, box: { x: 0, y: 0, w: 1, h: 1 }, tail: null })),
    sfx: sfx ? { text: sfx, x: 0, y: 0, size: 1, angle: 0 } : null,
  });
  it("웹툰 컷을 컷 번호가 붙은 줄로 바꿔요 (줄바꿈은 한 줄로)", () => {
    expect(panelLines([panel(1, ["안녕\n하세요"], "쾅"), panel(2, ["가자"])])).toEqual(["1컷: 안녕 하세요", "1컷 효과음: 쾅", "2컷: 가자"]);
  });
  it("바뀐 줄만 언어별로 골라요", () => {
    const before = { ko: ["첫 문단.", "그는 비루한 몰골이었다.", "끝."], en: ["A.", "B."] };
    const after = { ko: ["첫 문단.", "그는 초라한 모습이었다.", "끝."], en: ["A.", "B."] };
    const c = snapshotChanges(before, after);
    expect(c).toHaveLength(1);
    expect(c[0].locale).toBe("ko");
    expect(c[0].changed).toBe(1);
    expect(c[0].diff[0].kind).toBe("changed");
  });
  it("바뀐 곳이 없으면 빈 목록", () => {
    expect(snapshotChanges({ ko: ["a"] }, { ko: ["a"] })).toEqual([]);
  });
});

describe("컷 대체텍스트 (화면낭독기)", () => {
  const withAlt = {
    kind: "lettered",
    panels: [
      { index: 1, image: "a.png", bubbles: [], sfx: { text: { ko: "쾅", en: "BANG" }, x: 1, y: 1, size: 10, angle: 0 }, alt: { ko: "수로가 젖은 갯벌을 달린다.", en: "Suro runs across the wet mudflat." } },
      { index: 2, image: "b.png", bubbles: [], sfx: null, alt: { ko: "등불 아래 빈 방." } },
      { index: 3, image: "c.png", bubbles: [], sfx: null },
    ],
  };
  it("언어에 맞는 장면 설명을 공개본에 넣어요", async () => {
    const { toPublishedPanels } = await import("./publish");
    expect(toPublishedPanels(withAlt, "ko")[0].alt).toBe("수로가 젖은 갯벌을 달린다.");
    expect(toPublishedPanels(withAlt, "en")[0].alt).toBe("Suro runs across the wet mudflat.");
  });
  it("영어 설명이 없으면 영어판에 한국어를 넣지 않고, 예전 결과는 그대로 공개돼요", async () => {
    const { toPublishedPanels } = await import("./publish");
    expect(toPublishedPanels(withAlt, "en")[1].alt).toBeUndefined();
    expect(toPublishedPanels(withAlt, "ko")[2].alt).toBeUndefined();
  });
  it("대체텍스트는 장면 설명과 효과음을 합쳐요", async () => {
    const { toPublishedPanels, panelAlt } = await import("./publish");
    const ko = toPublishedPanels(withAlt, "ko");
    const en = toPublishedPanels(withAlt, "en");
    expect(panelAlt(ko[0], "ko")).toBe("수로가 젖은 갯벌을 달린다. 효과음: 쾅");
    expect(panelAlt(en[0], "en")).toBe("Suro runs across the wet mudflat. Sound effect: BANG");
    expect(panelAlt(ko[2], "ko")).toBe("");
  });
});

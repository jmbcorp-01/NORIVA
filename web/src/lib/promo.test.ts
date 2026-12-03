import { describe, expect, it } from "vitest";
import type { PromoShot, PromoState } from "@/db/schema";
import { estimateRender, estimateShots, isPromoJob, publishedVideo, voiceLines } from "./promo";

const shot = (id: string, extra: Partial<PromoShot> = {}): PromoShot => ({
  id,
  kind: "scene",
  characters: [],
  prompt: "",
  motion: "",
  narration: { en: "The tide brings the dead.", ko: "물때가 죽은 이를 데려와요." },
  highlight: { en: [], ko: [] },
  still: `k/${id}.png`,
  picked: true,
  ...extra,
});

const plan = {
  title: { en: "Salt Road", ko: "소금 길" },
  tagline: { en: "", ko: "" },
  cta: { en: "Episode 1 FREE", ko: "1화 무료" },
  music: "",
  meta: { en: { title: "", description: "", hashtags: [] }, ko: { title: "", description: "", hashtags: [] } },
  shots: [],
  cast: [],
};

describe("홍보 영상 예상 비용 (작업기와 같은 셈법)", () => {
  it("고른 컷 중 영상이 없는 것만 셈해요", () => {
    const st: PromoState = { plan, shots: [shot("s1"), shot("s2", { clip: "c.mp4" }), shot("s3", { picked: false }), shot("s4", { still: undefined })] };
    const e = estimateRender(st);
    expect(e.clips).toBe(1);
    expect(voiceLines(st, "en").map(([id]) => id)).toEqual(["s1", "s2", "title", "cta"]);
  });

  it("이미 만든 목소리 줄은 글이 같으면 다시 셈하지 않아요", () => {
    const st: PromoState = { plan, shots: [shot("s1", { clip: "c.mp4" })] };
    const all = estimateRender(st).chars;
    st.voice = { en: { s1: { text: "The tide brings the dead.", hash: "x", key: "k", words: [] } } };
    expect(estimateRender(st).chars).toBe(all - "The tide brings the dead.".length);
  });

  it("컷 그리기 예상은 웹소설이 인물 카드만큼 더 들어요", () => {
    expect(estimateShots("novel").low).toBeGreaterThan(estimateShots("webtoon").low);
    expect(estimateShots("novel").high).toBeLessThan(2);
  });

  it("독자 화면에는 승인한 영상만, 언어가 없으면 영어판", () => {
    const o = { video: "v", small: "s", poster: "p", seconds: 20 };
    expect(publishedVideo({ outputs: { en: o } }, "en")).toBeNull();
    expect(publishedVideo({ published: { en: o } }, "ko")).toBe(o);
    expect(isPromoJob("promo_render")).toBe(true);
    expect(isPromoJob("cover")).toBe(false);
  });
});

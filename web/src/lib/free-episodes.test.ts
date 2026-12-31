import { describe, expect, it } from "vitest";
import type { PromoState } from "@/db/schema";
import { freeCta, freeEpisodesShown, newlyLocked } from "./free-episodes";
import { ctaStale, estimateRender, withFreeCta } from "./promo";

describe("무료 회차 → 예고편 끝 화면 (작업기 free_cta와 같게)", () => {
  it.each([
    [{ paid: true, freeEpisodes: 10 }, "Episodes 1–10 FREE", "1~10화 무료"],
    [{ paid: true, freeEpisodes: 3 }, "Episodes 1–3 FREE", "1~3화 무료"],
    [{ paid: true, freeEpisodes: 1 }, "Episode 1 FREE", "1화 무료"],
    [{ paid: true, freeEpisodes: 0 }, "Now on NORIVA", "지금 노리바에서"],
    [{ paid: false, freeEpisodes: 3 }, "Read it FREE", "무료로 보기"],
    [{ paid: true, freeEpisodes: 3, isDummy: true }, "Read it FREE", "무료로 보기"],
  ])("%o", (sale, en, ko) => {
    expect(freeCta(sale).cta).toEqual({ en, ko });
  });

  it("상세 페이지 안내는 유료 작품에서만, 회차 수를 넘지 않게", () => {
    expect(freeEpisodesShown({ paid: true, freeEpisodes: 10 }, 4)).toBe(4);
    expect(freeEpisodesShown({ paid: true, freeEpisodes: 10 }, 30)).toBe(10);
    expect(freeEpisodesShown({ paid: false, freeEpisodes: 10 }, 30)).toBe(0);
  });
});

describe("무료 회차를 바꾸면 만든 예고편의 끝 화면만 다시", () => {
  const plan = {
    title: { en: "Salt Road", ko: "소금 길" },
    tagline: { en: "", ko: "" },
    cta: { en: "Episode 1 FREE", ko: "1화 무료" },
    ctaVoice: { en: "Read it free.", ko: "1화 무료로 읽어요." },
    music: "",
    meta: { en: { title: "", description: "", hashtags: [] }, ko: { title: "", description: "", hashtags: [] } },
    shots: [],
    cast: [],
  };
  const shot = { id: "s1", kind: "scene" as const, characters: [], prompt: "", motion: "", narration: { en: "Hi.", ko: "안녕." }, highlight: { en: [], ko: [] }, still: "k.png", clip: "c.mp4", picked: true };
  const st: PromoState = { plan, shots: [shot], outputs: { en: { video: "v", small: "s", poster: "p", seconds: 20 } } };
  const sale = { paid: true, freeEpisodes: 10 };

  it("예전 끝 화면이면 알리고, 화면은 새 끝 화면으로 보여 줘요", () => {
    expect(ctaStale(st, sale)).toBe(true);
    const next = withFreeCta(st, sale);
    expect(next.plan?.cta.ko).toBe("1~10화 무료");
    expect(ctaStale(next, sale)).toBe(false);
  });

  it("예상 비용에는 컷 영상 없이 내레이션만 들어가요", () => {
    const e = estimateRender(withFreeCta(st, sale));
    expect(e.clips).toBe(0);
    expect(e.chars).toBeGreaterThan(0);
  });
});

describe("무료 회차 줄이기", () => {
  it("유료 작품에서 새로 잠기는 공개 회차만 알려 줘요", () => {
    expect(newlyLocked({ paid: true, free: 5 }, 3, [6, 5, 4, 1])).toEqual([4, 5]);
    expect(newlyLocked({ paid: true, free: 5 }, 8, [6, 7])).toEqual([]);
    expect(newlyLocked({ paid: false, free: 5 }, 0, [1, 2])).toEqual([]);
  });
});

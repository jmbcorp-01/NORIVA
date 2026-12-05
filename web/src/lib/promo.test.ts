import { describe, expect, it } from "vitest";
import type { PromoShot, PromoState } from "@/db/schema";
import { PROMO_MOODS, PROMO_VOICES, estimateRender, estimateShots, isPromoJob, moodForGenre, moodOf, publishedVideo, voiceLines, voiceName, voiceOf, voiceScript, voiceStale, withGenreMood } from "./promo";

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

  it("내레이션은 언어마다 한 번에: 글·분위기·목소리가 같으면 다시 셈하지 않아요", () => {
    const st: PromoState = { plan: { ...plan, mood: "dark" }, shots: [shot("s1", { clip: "c.mp4", delivery: "whispering" })] };
    expect(voiceScript(st, "en")).toBe("[whispering] The tide brings the dead. [pause] [slow, dramatic] Salt Road [pause] [slow, dramatic] Episode 1 FREE");
    const all = estimateRender(st).chars;
    expect(all).toBe(voiceScript(st, "en").length + voiceScript(st, "ko").length);
    const take = (lang: "en" | "ko") => ({
      _take: { text: voiceScript(st, lang), hash: "h", key: "k", words: [] as [string, number][], voice: voiceOf(st, lang)!, mood: "dark" },
      ...Object.fromEntries(voiceLines(st, lang).map(([id, text]) => [id, { text, hash: "h", key: "k", words: [] as [string, number][] }])),
    });
    st.voice = { en: take("en"), ko: take("ko") };
    expect(estimateRender(st).chars).toBe(0);
    // 한국어 한 줄만 고치면 한국어만 다시
    st.shots![0].narration = { ...st.shots![0].narration, ko: "바다가 부른다." };
    expect(voiceStale(st, "en")).toBe(false);
    expect(voiceStale(st, "ko")).toBe(true);
  });

  it("대표가 분위기를 바꾸면 그 분위기 목소리와 말투로 두 언어 모두 다시 읽어요", () => {
    const st: PromoState = { plan: { ...plan, mood: "dark" }, shots: [shot("s1", { delivery: "whispering" })] };
    expect(moodOf(st)).toBe("dark");
    expect(voiceOf(st, "ko")).toBeNull(); // 작업기가 아직 안 골랐어요
    st.voicePick = { mood: "dark", en: PROMO_VOICES.dark.en[1].id, ko: PROMO_VOICES.dark.ko[2].id };
    expect(voiceOf(st, "ko")).toBe(PROMO_VOICES.dark.ko[2].id);
    st.voiceChoice = { mood: "comedy" };
    expect(moodOf(st)).toBe("comedy");
    expect(voiceOf(st, "en")).toBeNull(); // 분위기가 바뀌면 고른 목소리는 쓰지 않아요 (작업기가 다시 골라요)
    expect(voiceScript(st, "en").startsWith("[playful] ")).toBe(true);
    st.voiceChoice = { mood: "comedy", en: "abcdefghijklmnopqrst" };
    expect(voiceOf(st, "en")).toBe("abcdefghijklmnopqrst");
    // 분위기가 없는 예전 영상은 작업기 기본 목소리를 따라요
    expect(voiceOf({ plan }, "en")).toBeNull();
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

describe("장르가 예고편 분위기를 정해요 (작업기 GENRE_MOODS와 같게)", () => {
  it("로맨스 장르는 AI가 음산하다고 해도 로맨스", () => {
    expect(moodForGenre("사극 로맨스", "dark")).toBe("romance");
    expect(moodForGenre("오컬트·호러", "dark")).toBe("dark");
    expect(moodForGenre("코믹", "dark")).toBe("comedy");
    expect(moodForGenre("로맨스 판타지", "mystic")).toBe("romance");
  });

  it("예전 음산한 콘티는 화면과 예상 비용도 로맨스 목소리·말투로, 대표가 고른 분위기는 그대로", () => {
    const st: PromoState = { plan: { ...plan, mood: "dark" }, shots: [shot("s1", { delivery: "whispering, ominous" })] };
    const fixed = withGenreMood(st, "사극 로맨스");
    expect(moodOf(fixed)).toBe("romance");
    expect(voiceOf(fixed, "en")).toBeNull();
    expect(voiceScript(fixed, "en")).toContain("[warm, smiling] The tide");
    expect(voiceScript(withGenreMood(st, "오컬트·호러"), "en")).toContain("[whispering, ominous]");
    expect(moodOf(withGenreMood({ ...st, voiceChoice: { mood: "dark" } }, "사극 로맨스"))).toBe("dark");
  });
});

describe("분위기마다 여러 목소리 (작업기 promo_voices.json과 같게)", () => {
  it("분위기마다 영어·한국어 3개 이상, 맨 앞이 기본, 이름을 찾아요", () => {
    for (const [mood, m] of Object.entries(PROMO_MOODS)) {
      for (const lang of ["en", "ko"] as const) {
        const list = PROMO_VOICES[mood as keyof typeof PROMO_MOODS][lang];
        expect(list.length).toBeGreaterThanOrEqual(3);
        expect(list[0].id).toBe(m[lang]);
        expect(voiceName(list[1].id)).toBe(list[1].name);
      }
    }
    expect(voiceName("nope")).toBeNull();
  });
});

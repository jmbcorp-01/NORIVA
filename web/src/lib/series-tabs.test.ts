import { describe, expect, it } from "vitest";
import { defaultSeriesTab, isSeriesTab, seriesTabHref, stagesNeedingAttention } from "./series-tabs";
import { seriesStagesShown, stageStates, type LatestArtifact, type Stage } from "./pipeline";

const ok = (stage: Stage): LatestArtifact => ({ id: stage, stage, status: "approved" });

describe("작품 화면 탭", () => {
  it("주소에 적힌 탭을 먼저 써요", () => {
    expect(defaultSeriesTab({ requested: "cover", attention: 3, readyForEpisodes: false, episodeCount: 0 })).toBe("cover");
    expect(isSeriesTab("nope")).toBe(false);
    expect(defaultSeriesTab({ requested: "nope", attention: 0, readyForEpisodes: true, episodeCount: 2 })).toBe("episodes");
  });

  it("손댈 단계가 있거나 회차를 아직 못 만들면 작품 단계부터 보여요", () => {
    expect(defaultSeriesTab({ attention: 1, readyForEpisodes: true, episodeCount: 5 })).toBe("stages");
    expect(defaultSeriesTab({ attention: 0, readyForEpisodes: false, episodeCount: 0 })).toBe("stages");
  });

  it("웹소설: 필수 단계가 모두 승인되면 ②+ 다음 부 설계가 남아 있어도 회차 탭이에요", () => {
    const stages = seriesStagesShown("novel");
    const latest = { concept: ok("concept"), story: ok("story"), characters: ok("characters"), research: ok("research") };
    const need = stagesNeedingAttention(stages, stageStates(stages, latest));
    expect(need).toEqual([]);
    expect(defaultSeriesTab({ attention: need.length, readyForEpisodes: true, episodeCount: 0 })).toBe("episodes");
  });

  it("웹툰: 화풍·주인공 시트가 남아 있으면 작품 단계 탭이에요", () => {
    const stages = seriesStagesShown("webtoon");
    expect(stages).toContain("style");
    const latest = { concept: ok("concept"), story: ok("story"), characters: ok("characters"), research: ok("research") };
    const need = stagesNeedingAttention(stages, stageStates(stages, latest));
    expect(need).toContain("style");
    expect(defaultSeriesTab({ attention: need.length, readyForEpisodes: true, episodeCount: 0 })).toBe("stages");
  });

  it("저장 뒤 돌아올 주소에 탭이 붙어요", () => {
    expect(seriesTabHref("abc", "cover", { saved: "1" })).toBe("/studio/series/abc?tab=cover&saved=1");
  });
});

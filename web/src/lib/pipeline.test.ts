import { describe, expect, it } from "vitest";
import {
  allDownstream,
  copyeditOutdated,
  rerunOnEdit,
  sheetBlockers,
  restGate,
  canStart,
  inputHash,
  nextToEnqueue,
  stageStates,
  UPSTREAM,
  ALL_STAGES,
  extraGuidelineAgents,
  stagesFor,
  episodeStagesFor,
  episodeOrderBlock,
  seriesStagesFor,
  seriesStagesShown,
  type LatestArtifact,
} from "./pipeline";
import { openThreadsDue } from "./story-ledger";

const a = (stage: LatestArtifact["stage"], status: LatestArtifact["status"]): LatestArtifact => ({
  id: stage + "-1",
  stage,
  status,
});

describe("pipeline order", () => {
  it("follows 장르·소재 > 스토리 > 인물 > 화풍 > 플롯 > 콘티 > 작화 > 말풍선 > 검수", () => {
    expect(UPSTREAM.story).toEqual(["concept"]);
    expect(UPSTREAM.characters).toEqual(["story"]);
    expect(UPSTREAM.storyboard).toEqual(["plot"]);
    expect(UPSTREAM.review).toEqual(["lettering"]);
  });

  it("has no cycles: every upstream comes earlier", () => {
    for (const s of ALL_STAGES) {
      for (const u of UPSTREAM[s]) {
        expect(ALL_STAGES.indexOf(u)).toBeLessThan(ALL_STAGES.indexOf(s));
      }
    }
  });
});

describe("approval gates", () => {
  it("locks a stage until its inputs are approved", () => {
    const latest = { concept: a("concept", "pending_review") };
    expect(canStart("story", latest)).toBe(false);
    expect(stageStates(["story"], latest).story).toBe("locked");
    const approved = { concept: a("concept", "approved") };
    expect(canStart("story", approved)).toBe(true);
    expect(stageStates(["story"], approved).story).toBe("ready");
  });

  it("treats an owner-edited result as approved", () => {
    expect(canStart("story", { concept: a("concept", "edited") })).toBe(true);
  });

  it("does not start a stage that is already generating", () => {
    expect(
      canStart("story", { concept: a("concept", "approved"), story: a("story", "generating") }),
    ).toBe(false);
  });

  it("needs style, characters and approved sheets before art", () => {
    const latest = {
      story: a("story", "approved"),
      characters: a("characters", "approved"),
      plot: a("plot", "approved"),
      storyboard: a("storyboard", "approved"),
    };
    expect(canStart("art", latest)).toBe(false);
    expect(canStart("art", { ...latest, style: a("style", "approved") })).toBe(false);
    expect(canStart("art", { ...latest, style: a("style", "approved"), sheets: a("sheets", "approved") })).toBe(false);
    expect(
      canStart("art", { ...latest, style: a("style", "approved"), sheets: a("sheets", "approved"), research: a("research", "approved") }),
    ).toBe(true);
  });
});

describe("downstream regeneration", () => {
  it("marks everything after the story as stale when the story changes", () => {
    expect(allDownstream("story")).toEqual([
      "characters",
      "research",
      "style",
      "sheets",
      "part",
      "plot",
      "storyboard",
      "art",
      "lettering",
      "review",
    ]);
  });

  it("only touches lettering and review when art changes", () => {
    expect(allDownstream("art")).toEqual(["lettering", "review"]);
  });

  it("enqueues the next stage in the same scope after approval", () => {
    expect(nextToEnqueue("concept", {})).toEqual(["story"]);
    // 작품 단계 승인은 회차 단계를 자동으로 시작하지 않아요
    // 인물 승인 뒤에는 고증 자료, 고증 자료 승인 뒤에 화풍
    expect(nextToEnqueue("characters", { concept: a("concept", "approved"), story: a("story", "approved") })).toEqual(["research"]);
    expect(nextToEnqueue("research", { characters: a("characters", "approved") })).toEqual(["style"]);
    expect(nextToEnqueue("style", { characters: a("characters", "approved"), research: a("research", "approved") })).toEqual(["sheets"]);
    expect(
      nextToEnqueue("storyboard", {
        style: a("style", "approved"),
        characters: a("characters", "approved"),
        sheets: a("sheets", "approved"),
        research: a("research", "approved"),
      }),
    ).toEqual([
      "art",
    ]);
  });

  it("hashes inputs independent of order", () => {
    expect(inputHash(["b", "a"])).toBe(inputHash(["a", "b", "a"]));
    expect(inputHash(["a"])).not.toBe(inputHash(["b"]));
  });
});

describe("sheetBlockers", () => {
  it("blocks approval when a main character sheet still has a critical defect", () => {
    const body = {
      characters: [
        { id: "sunjeong", name: "순정", role: "main", defects: [{ severity: "critical" }, { severity: "minor" }] },
        { id: "suro", name: "수로", role: "main", defects: [{ severity: "major" }] },
        { id: "elder", name: "노인", role: "supporting", defects: [{ severity: "critical" }] },
      ],
    };
    expect(sheetBlockers(body)).toEqual(["순정"]);
    expect(sheetBlockers({ characters: [] })).toEqual([]);
    expect(sheetBlockers(null)).toEqual([]);
  });
});

describe("restGate", () => {
  const panels = [
    { index: 1, score: 40, passed: false },
    { index: 2, score: 55, passed: false },
    { index: 3, score: 90, passed: true },
  ];
  it("blocks the rest when no test panel passed and estimates the cost", () => {
    const g = restGate({ panels, test_panels: [1, 2], model: "fal-ai/nano-banana-pro" }, 10);
    expect(g).toEqual({ passed: 0, total: 2, estimate: 4.4, blocked: true });
  });
  it("lets the rest through when a test panel passed", () => {
    const g = restGate({ panels, test_panels: [1, 3], model: "fal-ai/nano-banana" }, 5);
    expect(g.blocked).toBe(false);
    expect(g.passed).toBe(1);
    expect(g.estimate).toBe(1.1);
  });
  it("does not block when nothing was checked yet", () => {
    expect(restGate({ panels: [{ index: 1 }], test_panels: [1] }, 3).blocked).toBe(false);
  });
});

describe("웹소설 단계 (07번)", () => {
  it("그림 단계 없이 플롯 → 집필 → 퇴고로 가요", () => {
    expect(stagesFor("novel")).toEqual(["concept", "story", "characters", "research", "part", "plot", "manuscript", "copyedit", "translate"]);
    expect(UPSTREAM.manuscript).toEqual(["plot", "characters", "research"]);
    expect(UPSTREAM.copyedit).toEqual(["manuscript"]);
  });

  it("웹소설은 고증 승인 뒤 화풍을, 플롯 승인 뒤 콘티를 큐에 넣지 않아요", () => {
    const series = { concept: a("concept", "approved"), story: a("story", "approved"), characters: a("characters", "approved") };
    expect(nextToEnqueue("research", series, "novel")).toEqual([]);
    expect(nextToEnqueue("research", series)).toEqual(["style"]);
    const ep = { ...series, research: a("research", "approved") };
    expect(nextToEnqueue("plot", ep, "novel")).toEqual(["manuscript"]);
    expect(nextToEnqueue("plot", ep)).toEqual(["storyboard"]);
    expect(nextToEnqueue("manuscript", ep, "novel")).toEqual(["copyedit"]);
  });

  it("웹툰 단계 흐름은 그대로예요", () => {
    expect(allDownstream("plot")).toEqual(["storyboard", "art", "lettering", "review"]);
    expect(allDownstream("plot", "novel")).toEqual(["manuscript", "copyedit", "translate"]);
    expect(allDownstream("characters", "novel")).toEqual(["research", "part", "plot", "manuscript", "copyedit", "translate"]);
  });

  it("웹소설 글 단계는 웹소설 작가 지침을 함께 읽어요", () => {
    expect(extraGuidelineAgents("story", "novel")).toEqual(["novelist"]);
    expect(extraGuidelineAgents("story")).toEqual([]);
    expect(extraGuidelineAgents("lettering")).toEqual(["translator_en"]);
  });
});

describe("웹소설 ⑧ 영어판", () => {
  it("퇴고 다음 단계이고, 퇴고를 승인하면 자동으로 시작돼요", () => {
    expect(episodeStagesFor("novel")).toEqual(["plot", "manuscript", "copyedit", "translate"]);
    expect(episodeStagesFor("webtoon")).not.toContain("translate");
    const latest = {
      plot: { id: "p", stage: "plot", status: "approved" },
      manuscript: { id: "m", stage: "manuscript", status: "approved" },
      copyedit: { id: "c", stage: "copyedit", status: "approved" },
    } as const;
    expect(nextToEnqueue("copyedit", latest, "novel")).toEqual(["translate"]);
    expect(allDownstream("manuscript", "novel")).toEqual(["copyedit", "translate"]);
  });
});

describe("결말까지 이어지게 (docs/02 8장)", () => {
  it("②+ 다음 부 설계는 웹툰·웹소설 모두 작품 단계에 있고, 인물을 승인해도 자동으로 시작하지 않아요", () => {
    expect(seriesStagesFor("webtoon")).toContain("part");
    expect(seriesStagesFor("novel")).toContain("part");
    expect(UPSTREAM.part).toEqual(["story", "characters"]);
    const latest = { concept: a("concept", "approved"), story: a("story", "approved") };
    expect(nextToEnqueue("characters", latest, "novel")).toEqual(["research"]);
    expect(nextToEnqueue("characters", latest, "webtoon")).not.toContain("part");
    expect(extraGuidelineAgents("part", "novel")).toContain("novelist");
    expect(seriesStagesShown("novel")).toEqual(["concept", "story", "part", "characters", "research"]);
    expect(seriesStagesShown("webtoon").slice(0, 4)).toEqual(["concept", "story", "part", "characters"]);
  });

  it("회차 순서 잠금: 앞 회차 플롯을 승인해야 다음 회차 플롯을 시작해요", () => {
    expect(episodeOrderBlock("plot", 1, null)).toBeNull();
    expect(episodeOrderBlock("plot", 5, { number: 4, plotApproved: false })).toContain("4화의 ⑤ 회차 플롯을 먼저 승인");
    expect(episodeOrderBlock("plot", 5, { number: 4, plotApproved: true, ledgerBusy: true })).toContain("줄거리 장부를 정리하는 중");
    expect(episodeOrderBlock("plot", 5, { number: 4, plotApproved: true })).toBeNull();
    // 집필·퇴고 같은 다른 단계는 막지 않아요 (플롯이 이미 순서를 지켰어요)
    expect(episodeOrderBlock("manuscript", 5, { number: 4, plotApproved: false })).toBeNull();
  });

  it("다음 회차까지 회수할 열린 떡밥", () => {
    const e = { open_threads: [{ name: "붉은 실", due: 4 }, { name: "먼 떡밥", due: 40 }, { name: "미정" }] };
    expect(openThreadsDue(e, 4).map((t) => t.name)).toEqual(["붉은 실"]);
  });
});

describe("직접 고친 집필과 퇴고", () => {
  it("웹소설 ⑥ 집필을 고치면 ⑦ 퇴고만 다시 해요 (영어판·그림 단계는 자동으로 안 돌려요)", () => {
    expect(rerunOnEdit("manuscript", "novel")).toEqual(["copyedit"]);
    expect(rerunOnEdit("copyedit", "novel")).toEqual([]);
    expect(rerunOnEdit("plot", "novel")).toEqual([]);
    expect(rerunOnEdit("plot", "webtoon")).toEqual([]);
    expect(rerunOnEdit("manuscript", "webtoon")).toEqual([]);
  });

  it("퇴고본이 읽은 원고와 지금 원고가 다르면 낡은 퇴고본이에요", () => {
    const ce = { original: "첫 줄\n둘째 줄", markdown: "고친 본문" };
    expect(copyeditOutdated(ce, { markdown: "첫 줄\n둘째 줄" })).toBe(false);
    expect(copyeditOutdated(ce, { markdown: "첫 줄\r\n둘째 줄\n" })).toBe(false); // 줄바꿈 형식·끝 공백 차이는 같은 글
    expect(copyeditOutdated(ce, { markdown: "첫 줄\n대표가 고친 둘째 줄" })).toBe(true);
    expect(copyeditOutdated({ markdown: "x" }, { markdown: "y" })).toBe(false); // 원고 기록이 없으면 막지 않아요
    expect(copyeditOutdated(ce, undefined)).toBe(false);
  });
});

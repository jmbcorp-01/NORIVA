import { describe, expect, it } from "vitest";
import { episodeFlow, flowTone, isFlowScore } from "./flow-score";

const f = (total: number) => ({ total, items: [], fixes: [], summary: "" });

describe("흐름 점수", () => {
  it("집필 점수가 있으면 집필, 없으면 플롯 점수를 회차 목록에 보여요", () => {
    expect(episodeFlow({ plot: f(70), manuscript: f(82) })).toEqual({ stage: "manuscript", total: 82 });
    expect(episodeFlow({ plot: f(70) })).toEqual({ stage: "plot", total: 70 });
    expect(episodeFlow({ plot: { checks: {} } })).toBeNull();
  });
  it("점수 색", () => {
    expect(flowTone(85)).toBe("good");
    expect(flowTone(70)).toBe("ok");
    expect(flowTone(50)).toBe("low");
    expect(isFlowScore(null)).toBe(false);
  });
});

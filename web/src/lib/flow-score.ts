// 흐름 점수 (worker textcheck.FLOW_ITEMS): ⑤ 회차 플롯·⑥ 집필이 앞 회차와 전체 이야기 속에서 얼마나 잘 흘러가는지 100점. 참고용이에요.
export type FlowScore = {
  total: number;
  items: { key: string; label: string; max: number; score: number; note: string }[];
  fixes: string[];
  summary: string;
};

export function isFlowScore(v: unknown): v is FlowScore {
  const f = v as FlowScore | null;
  return !!f && typeof f.total === "number" && Array.isArray(f.items);
}

/** 점수 색: 80 이상 좋음, 65 미만 손볼 곳 많음 */
export function flowTone(total: number): "good" | "ok" | "low" {
  return total >= 80 ? "good" : total >= 65 ? "ok" : "low";
}

/** 회차 목록에 보일 점수: 집필이 있으면 집필, 없으면 플롯 */
export function episodeFlow(byStage: { plot?: unknown; manuscript?: unknown }): { stage: "plot" | "manuscript"; total: number } | null {
  if (isFlowScore(byStage.manuscript)) return { stage: "manuscript", total: byStage.manuscript.total };
  if (isFlowScore(byStage.plot)) return { stage: "plot", total: byStage.plot.total };
  return null;
}

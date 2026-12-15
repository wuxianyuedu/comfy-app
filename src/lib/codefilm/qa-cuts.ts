/** 剪辑节奏 QA（v4 / L3）：从 `qa-rules` 拆出（该文件触到 400 行 lint 上限）。 */
import type { CodeFilmContract } from "./contract-schema";
import type { QaIssue } from "./qa-types";

/** 剪辑节奏（v4 / L3）：切点必须落在切片边界（不含片尾）、趋于唯一升序、转场时长合法。 */
export function checkCuts(contract: CodeFilmContract): Array<QaIssue> {
  const cuts = contract.timeline.cuts;
  if (cuts.length === 0) {
    return [];
  }
  const issues: Array<QaIssue> = [];
  const boundaries = new Set(contract.timeline.shots.slice(0, -1).map((slice) => slice.endFrame));
  let prev = 0;
  for (const [i, cut] of cuts.entries()) {
    const path = `timeline.cuts[${i}]`;
    if (!boundaries.has(cut.atFrame)) {
      issues.push({
        path: `${path}.atFrame`,
        message: `切点 ${cut.atFrame} 不在任何切片边界上（或落在片尾）`,
      });
    }
    if (cut.atFrame <= prev) {
      issues.push({ path: `${path}.atFrame`, message: "切点必须严格递增" });
    }
    prev = cut.atFrame;
    const duration = cut.duration ?? 0;
    if (cut.kind === "hard" && duration !== 0) {
      issues.push({ path: `${path}.duration`, message: "硬切不能有转场时长" });
    }
    if (cut.kind !== "hard" && duration <= 0) {
      issues.push({ path: `${path}.duration`, message: `${cut.kind} 必须给正数转场时长` });
    }
  }
  return issues;
}

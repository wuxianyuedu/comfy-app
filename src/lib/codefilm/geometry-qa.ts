/** 几何 QA（P3 的可测部分）：渲染前的四类数据层检测。
 *
 *  穿模 / 脚滑 / 抖动 / 突现此前在 P3 才做，今天先把**不依赖 WebGL 的那部分**
 *  落在纯函数里：用合同已有的 layout（position / bounds）、actionRef、关键帧
 *  时间与出场角色就能判定的问题，在渲染前带字段路径退回。真渲染阶段的像素级
 *  抽检由后续 headless worker 补，这里只做「数据与编排层」的门禁。
 *
 *  判据刻意保守：只报确定由合同数据能证的问题，不猜视觉效果。 */
import { expandKeyframesInOrder } from "./keyframe-expander";
import type { CodeFilmContract } from "./contract-schema";
import type { QaIssue } from "./qa-types";

/** 有实体边界的物体（排除场景：场景 bounds 大，重叠是常态）。 */
type Solid = { height: number; id: string; width: number; x: number; y: number; z: number };

/** 合同 → 四类几何问题（一次报全）。 */
export function checkGeometry(contract: CodeFilmContract): Array<QaIssue> {
  return [
    ...checkClipping(contract),
    ...checkFootSliding(contract),
    ...checkJitter(contract),
    ...checkPopIn(contract),
  ];
}

/** 穿模：两个有边界的实体初始站位包围盒重叠且同平面 → 一开场就叠在一起。 */
function checkClipping(contract: CodeFilmContract): Array<QaIssue> {
  const solids: Array<Solid> = [];
  for (const e of contract.layout) {
    if (e.kind === "scene" || e.bounds === undefined) {
      continue;
    }
    solids.push({
      height: e.bounds.height,
      id: e.id,
      width: e.bounds.width,
      x: e.position.x,
      y: e.position.y,
      z: e.position.z,
    });
  }
  const issues: Array<QaIssue> = [];
  for (const [i, a] of solids.entries()) {
    for (const b of solids.slice(i + 1)) {
      if (a.z !== b.z) {
        continue;
      }
      const overlapX = Math.abs(a.x - b.x) < (a.width + b.width) / 2;
      const overlapY = Math.abs(a.y - b.y) < (a.height + b.height) / 2;
      if (overlapX && overlapY) {
        issues.push({
          path: `layout.${b.id}`,
          message: `实体 ${a.id} 与 ${b.id} 初始包围盒重叠（穿模）：请错开站位`,
        });
      }
    }
  }
  return issues;
}

/** 脚滑：位移招式（knockback / dodge）之前没有命中类动作支撑 → 凭空位移。
 *  数据层只判「无因位移」这一确定形态；像素级滑动留给 headless 抽检。 */
function checkFootSliding(contract: CodeFilmContract): Array<QaIssue> {
  const frames = expandKeyframesInOrder(contract);
  const issues: Array<QaIssue> = [];
  for (const frame of frames) {
    if (frame.actionRef !== "knockback" && frame.actionRef !== "dodge") {
      continue;
    }
    const hasCause = frames.some(
      (other) =>
        other.frame <= frame.frame &&
        other.actorId !== frame.actorId &&
        (other.actionRef === "punch" || other.actionRef === "impact"),
    );
    if (!hasCause) {
      issues.push({
        path: `shots.${frame.shotId}.actionBeats.${frame.actorId}`,
        message: `角色 ${frame.actorId} 的位移招式 ${frame.actionRef} 之前没有命中动作（脚滑）`,
      });
    }
  }
  return issues;
}

/** 抖动：同一镜同一角色的两个节拍落在同一帧但姿态不同 → 逐帧翻转。 */
function checkJitter(contract: CodeFilmContract): Array<QaIssue> {
  const issues: Array<QaIssue> = [];
  for (const [si, shot] of contract.shots.entries()) {
    const seen = new Map<string, string>();
    for (const [bi, beat] of shot.actionBeats.entries()) {
      for (const kf of beat.keyframes ?? []) {
        const key = `${beat.actorId}@${beat.t + kf.t}`;
        const prev = seen.get(key);
        if (prev !== undefined && prev !== kf.pose) {
          issues.push({
            path: `shots[${si}].actionBeats[${bi}].keyframes`,
            message: `角色 ${beat.actorId} 在同一帧有不同姿态（抖动）：${prev} / ${kf.pose}`,
          });
        }
        seen.set(key, kf.pose);
      }
    }
  }
  return issues;
}

/** 突现：节拍引用的 actor / target 不在该镜 characterIds 里 → 实体未声明却参与演出。 */
function checkPopIn(contract: CodeFilmContract): Array<QaIssue> {
  const issues: Array<QaIssue> = [];
  for (const [si, shot] of contract.shots.entries()) {
    const present = new Set(shot.characterIds);
    for (const [bi, beat] of shot.actionBeats.entries()) {
      if (!present.has(beat.actorId)) {
        issues.push({
          path: `shots[${si}].actionBeats[${bi}].actorId`,
          message: `角色 ${beat.actorId} 未在本镜 characterIds 中声明却出场（突现）`,
        });
      }
      if (beat.targetId !== undefined && !present.has(beat.targetId)) {
        issues.push({
          path: `shots[${si}].actionBeats[${bi}].targetId`,
          message: `目标 ${beat.targetId} 未在本镜 characterIds 中声明却被作用（突现）`,
        });
      }
    }
  }
  return issues;
}

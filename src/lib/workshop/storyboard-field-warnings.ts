/**
 * 分镜写侧字段联动校验（ISSUE #5333）：AI 经 MCP 写草稿时，形状合法但字段之间不自洽
 * 的情况（选段终点≤起点、职责数超图数、覆盖来源顺序颠倒）给出可读提示。
 * 纯函数：只吐问题清单，不抛、不阻断写入；复用 segments / coverage 的既有判据。
 */
import { normalizeSegments } from "./segments";
import { shotLabel } from "./shot-label";

export type StoryboardFieldShot = {
  coverageFromShotId?: string;
  id: string;
  index: number;
  referenceImages?: ReadonlyArray<string>;
  referenceRoles?: unknown;
  segments?: unknown;
};

/** 按镜头给出「哪个镜头哪个字段」级别的可读提示。 */
export function storyboardFieldWarnings(shots: ReadonlyArray<StoryboardFieldShot>): Array<string> {
  const warnings: Array<string> = [];
  const position = new Map(shots.map((shot) => [shot.id, shot.index]));

  shots.forEach((shot) => {
    const no = shotLabel(shot.index);
    /* 选段：normalizeSegments 会跳过非法项；若有项被跳过就提示是哪一镜。 */
    const rawSegments = Array.isArray(shot.segments) ? shot.segments : [];
    const valid = normalizeSegments(shot.segments);
    if (valid.length < rawSegments.length) {
      warnings.push(
        `第 ${no} 镜 segments 有 ${rawSegments.length - valid.length} 段被跳过：终点须大于起点且形状合法`,
      );
    }

    /* 职责列表与图片槽位对齐。 */
    const roles = Array.isArray(shot.referenceRoles) ? shot.referenceRoles : [];
    const images = shot.referenceImages ?? [];
    if (roles.length > images.length) {
      warnings.push(
        `第 ${no} 镜 referenceRoles 有 ${roles.length} 项但 referenceImages 只有 ${images.length} 张：多余职责被截断`,
      );
    }

    /* 覆盖来源顺序：必须排在基础动作镜之后。 */
    const from = shot.coverageFromShotId;
    if (typeof from === "string" && from !== "") {
      const baseIndex = position.get(from);
      if (baseIndex === undefined) {
        warnings.push(`第 ${no} 镜 coverageFromShotId=${from} 不在本片镜头表里`);
      } else if (baseIndex > shot.index) {
        warnings.push(`第 ${no} 镜的覆盖来源 ${from} 排在本镜之后：请先生成基础动作再补机位`);
      }
    }
  });

  return warnings;
}

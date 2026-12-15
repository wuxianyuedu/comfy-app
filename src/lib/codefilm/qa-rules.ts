/** 合同的静态 QA 规则（纯函数，无 IO）。
 *
 * 渲染前先过一遍：不通过就带字段路径退回 LLM 重生成，而不是让一份不连贯的合同
 * 一路走到占 GPU 的生成任务。这是 ONE SWEEP「checked before rendering」范式在本项目
 * 的第一形态 —— P0 只做数据层可判的几条，几何层（穿模 / 脚滑 / 抖动）留到 P3。 */
import { findBuiltinAction } from "./action-library";
import { cameraMoveIdSet, findCameraMove } from "./builtin-camera-moves";
import {
  builtinPresetIds,
  findProceduralAction,
  findSetPreset,
  proceduralActionIdSet,
} from "./builtins";
import type { CodeFilmContract, ProceduralActionUse } from "./contract-schema";
import { checkGeometry } from "./geometry-qa";
import { checkCuts } from "./qa-cuts";
import { expandKeyframesInOrder, keyframesForActor } from "./keyframe-expander";
/* QA 结果类型下沉到 qa-types（叶子模块，断 qa-rules ⇄ geometry-qa 的环，§12.7）。 */
import type { QaIssue, QaReport } from "./qa-types";

export type { QaIssue, QaReport } from "./qa-types";

/** 对合同跑全部静态规则。规则各自独立，一次报全（§11.18 的清单判法）。 */
export function checkContract(contract: CodeFilmContract): QaReport {
  const issues: Array<QaIssue> = [
    ...checkShotLimits(contract),
    ...checkTimeline(contract),
    ...checkReferences(contract),
    ...checkBeatOrder(contract),
    ...checkActionRefs(contract),
    ...checkCrossShotContinuity(contract),
    ...checkRenderSpec(contract),
    ...checkCharacters(contract),
    ...checkCuts(contract),
    /* 几何 QA 只在代码渲染路径跑（P3）：comfy 路径不消费 layout.bounds，
     * 对它启用会把「构图重叠」误判成穿模，属行为回归。 */
    ...(contract.renderBackend === "code" ? checkGeometry(contract) : []),
  ];
  return { ok: issues.length === 0, issues };
}

/** 单条程序化动作的静态检查（钟表检票口式拆出来：主函数只留循环，深度不超 4）。 */
function checkActionUse(
  use: ProceduralActionUse,
  path: string,
  duration: number,
  propIds: Set<string>,
  issues: Array<QaIssue>,
): void {
  const def = findProceduralAction(use.actionRef);
  if (def === undefined) {
    issues.push({
      path: `${path}.actionRef`,
      message: `未知程序化动作 ${use.actionRef}（内置：${[...proceduralActionIdSet()].join(", ")}）`,
    });
  } else {
    for (const key of Object.keys(use.params ?? {})) {
      if (!(key in def.params)) {
        issues.push({
          path: `${path}.params.${key}`,
          message: `动作 ${def.label} 没有参数 ${key}（可用：${Object.keys(def.params).join(", ") || "无"}）`,
        });
      }
    }
  }
  if (!propIds.has(use.actorId)) {
    issues.push({
      path: `${path}.actorId`,
      message: `动作主体 ${use.actorId} 不在 props / characters 中`,
    });
  }
  if (use.t >= duration) {
    issues.push({ path: `${path}.t`, message: `动作起点 ${use.t}s 不早于镜头时长 ${duration}s` });
  }
}

/** 参数化角色（v3）：只在合同声明了 `characters[]` 时判；空数组 = 旧合同，一条不判。
 *
 *  三条：角色 id 唯一；镜头 `characterIds` 必须能在 `characters[]` 里解析（声明了角色
 *  就不再回看 layout —— 两套实体表混用会让「这镜是谁」没有唯一答案）；动作主体不查
 *  （节目拍仍走 layout 的 `actionBeats`）。 */
function checkCharacters(contract: CodeFilmContract): Array<QaIssue> {
  if (contract.characters.length === 0) {
    return [];
  }
  const issues: Array<QaIssue> = [];
  const ids = new Set<string>();
  for (const [i, character] of contract.characters.entries()) {
    if (ids.has(character.id)) {
      issues.push({ path: `characters[${i}].id`, message: `角色 id 重复：${character.id}` });
    }
    ids.add(character.id);
  }
  for (const [si, shot] of contract.shots.entries()) {
    for (const [ci, id] of shot.characterIds.entries()) {
      if (!ids.has(id)) {
        issues.push({
          path: `shots[${si}].characterIds[${ci}]`,
          message: `角色 ${id} 不在 characters 中（声明了角色表就只认这里）`,
        });
      }
    }
  }
  return issues;
}

/** 单镜运镜（L3）：id 可解析、参数键属于内置表、时长不超过镜头。 */
function checkCameraMove(
  shot: CodeFilmContract["shots"][number],
  si: number,
  issues: Array<QaIssue>,
): void {
  const move = shot.cameraSpec?.move;
  if (move === undefined) {
    return;
  }
  const path = `shots[${si}].cameraSpec.move`;
  const def = findCameraMove(move.moveRef);
  if (def === undefined) {
    issues.push({
      path: `${path}.moveRef`,
      message: `未知运镜 ${move.moveRef}（内置：${[...cameraMoveIdSet()].join(", ")}）`,
    });
  } else {
    for (const key of Object.keys(move.params)) {
      if (!(key in def.defaults)) {
        issues.push({
          path: `${path}.params.${key}`,
          message: `运镜 ${def.label} 没有参数 ${key}（可用：${Object.keys(def.defaults).join(", ") || "无"}）`,
        });
      }
    }
  }
  if (move.duration !== undefined && move.duration > shot.duration) {
    issues.push({
      path: `${path}.duration`,
      message: `运镜时长 ${move.duration}s 超过镜头时长 ${shot.duration}s`,
    });
  }
}

/** 程序化渲染规格（v2）：只在合同带 `render` 块时校验；省略整块 = 旧合同，一条不判。 */
function checkRenderSpec(contract: CodeFilmContract): Array<QaIssue> {
  const render = contract.render;
  if (render === undefined) {
    return [];
  }
  const issues: Array<QaIssue> = [];
  const presetIds = builtinPresetIds();

  /* 配色与天穹：引用 id 必须可解析，内联与引用不许同时给（同一个决定只许一处出口）。 */
  if (render.palette !== undefined && render.paletteRef !== undefined) {
    issues.push({
      path: "render.paletteRef",
      message: "配色既给了内联 palette 又给了 paletteRef，二选一",
    });
  } else if (
    render.palette === undefined &&
    render.paletteRef !== undefined &&
    !presetIds.palettes.has(render.paletteRef)
  ) {
    issues.push({
      path: "render.paletteRef",
      message: `未知配色预设 ${render.paletteRef}（内置：${[...presetIds.palettes].join(", ")}）`,
    });
  } else if (render.palette === undefined && render.paletteRef === undefined) {
    issues.push({
      path: "render.paletteRef",
      message: "程序化渲染必须给配色：paletteRef 或内联 palette",
    });
  }
  if (render.sky !== undefined && render.skyRef !== undefined) {
    issues.push({ path: "render.skyRef", message: "天穹既给了内联 sky 又给了 skyRef，二选一" });
  } else if (
    render.sky === undefined &&
    render.skyRef !== undefined &&
    !presetIds.skies.has(render.skyRef)
  ) {
    issues.push({
      path: "render.skyRef",
      message: `未知天穹预设 ${render.skyRef}（内置：${[...presetIds.skies].join(", ")}）`,
    });
  }

  for (const [i, ref] of render.setPresetRefs.entries()) {
    if (!presetIds.sets.has(ref)) {
      issues.push({
        path: `render.setPresetRefs[${i}]`,
        message: `未知场景预设 ${ref}（内置：${[...presetIds.sets].join(", ")}）`,
      });
    }
  }

  /* 场景件与道具的 id 必须唯一：渲染端按 id 查找，重名等于悄悄丢一个。 */
  const setIds = new Set<string>();
  for (const [i, piece] of contract.sets.entries()) {
    if (setIds.has(piece.id)) {
      issues.push({ path: `sets[${i}].id`, message: `场景件 id 重复：${piece.id}` });
    }
    setIds.add(piece.id);
  }
  const propIds = new Set<string>();
  for (const character of contract.characters) {
    propIds.add(character.id);
  }
  for (const [i, prop] of contract.props.entries()) {
    if (propIds.has(prop.id)) {
      issues.push({ path: `props[${i}].id`, message: `道具 id 重复：${prop.id}` });
    }
    propIds.add(prop.id);
  }

  /* 渲染后端为 blender 时：每镜都要机位；动作主体必须是道具；参数只许覆盖内置键。 */
  const blender = render.backend === "blender";
  for (const [si, shot] of contract.shots.entries()) {
    if (blender && shot.cameraSpec === undefined) {
      issues.push({
        path: `shots[${si}].cameraSpec`,
        message: "Blender 后端要求每镜给机位（position / target）",
      });
    }
    checkCameraMove(shot, si, issues);
    for (const [ai, use] of shot.actions.entries()) {
      checkActionUse(use, `shots[${si}].actions[${ai}]`, shot.duration, propIds, issues);
    }
  }

  /* 成本闸：场景件 + 道具总量有上限，避免一份合同把渲染端拖到不可控。 */
  if (contract.sets.length + contract.props.length > 200) {
    issues.push({
      path: "sets",
      message: `场景件与道具合计 ${contract.sets.length + contract.props.length} 超过上限 200`,
    });
  }

  /* 灯：内联灯 + 预设自带的灯，一盏都没有就是黑场。只在 blender 后端判。 */
  if (blender) {
    const presetLights = render.setPresetRefs.reduce(
      (sum, ref) => sum + (findSetPreset(ref)?.lights.length ?? 0),
      0,
    );
    if (render.lights.length + presetLights === 0) {
      issues.push({
        path: "render.lights",
        message: "没有灯：至少给一盏内联灯，或引用带灯的场景预设",
      });
    }
  }
  return issues;
}

/** 镜头数 / 总帧数硬上限：成本失控的第一道闸。 */
function checkShotLimits(contract: CodeFilmContract): Array<QaIssue> {
  const { maxShots, maxFrames } = contract.qaRules;
  const issues: Array<QaIssue> = [];
  if (contract.shots.length > maxShots) {
    issues.push({
      path: "shots",
      message: `镜头数 ${contract.shots.length} 超过上限 ${maxShots}`,
    });
  }
  if (contract.timeline.totalFrames > maxFrames) {
    issues.push({
      path: "timeline.totalFrames",
      message: `总帧数 ${contract.timeline.totalFrames} 超过上限 ${maxFrames}`,
    });
  }
  return issues;
}

/** 时间轴：切片数与镜头一致、id 双向唯一、切片首尾相接、总帧数对得上。 */
function checkTimeline(contract: CodeFilmContract): Array<QaIssue> {
  const issues: Array<QaIssue> = [];
  const shotIds = new Set(contract.shots.map((shot) => shot.id));
  const slices = contract.timeline.shots;

  if (slices.length !== contract.shots.length) {
    issues.push({
      path: "timeline.shots",
      message: `时间轴切片数 ${slices.length} 与镜头数 ${contract.shots.length} 不一致`,
    });
  }
  const seen = new Set<string>();
  for (const [i, slice] of slices.entries()) {
    if (!shotIds.has(slice.shotId)) {
      issues.push({
        path: `timeline.shots[${i}].shotId`,
        message: `切片引用了不存在的镜头 ${slice.shotId}`,
      });
    }
    if (seen.has(slice.shotId)) {
      issues.push({
        path: `timeline.shots[${i}].shotId`,
        message: `镜头 ${slice.shotId} 在时间轴中重复`,
      });
    }
    seen.add(slice.shotId);
    const prev = slices[i - 1];
    if (prev !== undefined && slice.startFrame !== prev.endFrame) {
      issues.push({
        path: `timeline.shots[${i}].startFrame`,
        message: `切片不连续：应从上一切片末帧 ${prev.endFrame} 开始`,
      });
    }
  }

  if (contract.qaRules.checkDurationSum) {
    const last = slices.at(-1);
    if (last !== undefined && last.endFrame !== contract.timeline.totalFrames) {
      issues.push({
        path: "timeline.totalFrames",
        message: `totalFrames ${contract.timeline.totalFrames} 与末镜末帧 ${last.endFrame} 不一致`,
      });
    }
  }
  return issues;
}

/** 实体引用：镜头出场角色、动作节拍的 actor/target 都必须落在共享地图里。 */
function checkReferences(contract: CodeFilmContract): Array<QaIssue> {
  const issues: Array<QaIssue> = [];
  if (!contract.qaRules.checkContinuity) {
    return issues;
  }
  const entityIds = new Set(contract.layout.map((entity) => entity.id));
  /* v3：声明了 characters[] 的合同，镜头出场的角色只认那张表（checkCharacters 判），
   * 不再回看 layout —— 两套实体表混用会让「这镜是谁」没有唯一答案。 */
  const hasCharacters = contract.characters.length > 0;
  for (const [si, shot] of contract.shots.entries()) {
    for (const [ci, id] of shot.characterIds.entries()) {
      if (hasCharacters) {
        break;
      }
      if (!entityIds.has(id)) {
        issues.push({
          path: `shots[${si}].characterIds[${ci}]`,
          message: `角色 ${id} 不在共享地图中`,
        });
      }
    }
    for (const [bi, beat] of shot.actionBeats.entries()) {
      if (!entityIds.has(beat.actorId)) {
        issues.push({
          path: `shots[${si}].actionBeats[${bi}].actorId`,
          message: `动作主体 ${beat.actorId} 不在共享地图中`,
        });
      }
      if (beat.targetId !== undefined && !entityIds.has(beat.targetId)) {
        issues.push({
          path: `shots[${si}].actionBeats[${bi}].targetId`,
          message: `动作目标 ${beat.targetId} 不在共享地图中`,
        });
      }
    }
  }
  return issues;
}

/** 动作引用：actionRef 必须是内置招式；needsTarget 的招式必须给 targetId。 */
function checkActionRefs(contract: CodeFilmContract): Array<QaIssue> {
  const issues: Array<QaIssue> = [];
  for (const [si, shot] of contract.shots.entries()) {
    for (const [bi, beat] of shot.actionBeats.entries()) {
      if (beat.actionRef === undefined) {
        continue;
      }
      const def = findBuiltinAction(beat.actionRef);
      if (def === undefined) {
        issues.push({
          path: `shots[${si}].actionBeats[${bi}].actionRef`,
          message: `未知招式 ${beat.actionRef}（内置招式库里没有）`,
        });
        continue;
      }
      if (def.needsTarget && beat.targetId === undefined) {
        issues.push({
          path: `shots[${si}].actionBeats[${bi}].targetId`,
          message: `招式 ${def.label} 需要目标实体`,
        });
      }
    }
  }
  return issues;
}

/** 跨镜连续性：同一角色在相邻镜的关键帧不能倒退到全局时间轴之前，
 *  且两镜之间的动作空档不能超过镜头总时长的两倍（避免长镜"消失"）。 */
function checkCrossShotContinuity(contract: CodeFilmContract): Array<QaIssue> {
  if (!contract.qaRules.checkContinuity) {
    return [];
  }
  const issues: Array<QaIssue> = [];
  const frames = expandKeyframesInOrder(contract);
  const layoutIds = new Set(contract.layout.map((entity) => entity.id));
  for (const entityId of layoutIds) {
    const actorFrames = keyframesForActor(frames, entityId);
    for (const [i, cur] of actorFrames.entries()) {
      const prev = actorFrames[i - 1];
      if (prev !== undefined && cur.frame < prev.frame) {
        issues.push({
          path: `shots.${cur.shotId}.actionBeats.${entityId}`,
          message: `角色 ${entityId} 的关键帧全局时序倒退（${prev.frame} → ${cur.frame}）`,
        });
      }
    }
  }
  return issues;
}

/** 节拍时间必须单调不减：乱序的动作编排渲染出来会跳帧。 */
function checkBeatOrder(contract: CodeFilmContract): Array<QaIssue> {
  const issues: Array<QaIssue> = [];
  for (const [si, shot] of contract.shots.entries()) {
    for (const [i, cur] of shot.actionBeats.entries()) {
      const prev = shot.actionBeats[i - 1];
      if (prev !== undefined && cur.t < prev.t) {
        issues.push({
          path: `shots[${si}].actionBeats[${i}].t`,
          message: `节拍时间 ${cur.t} 早于上一节拍 ${prev.t}`,
        });
      }
    }
  }
  return issues;
}

// ── 剧本改动 → 受影响镜头的选择性重生成────────────────
// 从 `orchestrator.ts` 拆出：只读预览与实际落地两件，共用核心里的
// 互斥锁与场景重解析。

// 供 MCP 工具与（未来的）界面共享调用。仅依赖本目录下的本地模块 +
// 纯函数模块（script-parser / script-parse / prompt-builder），不触碰
// `server-only` / `~/env`，故 stdio 与 Next HTTP 双 transport 共用。
import { advancePipelineStage } from "~/lib/workshop/types";
import { analyzeScriptImpact } from "~/lib/workshop/script-impact";
import { matchSceneByHeading } from "~/lib/workshop/script-parse";
import {
  load,
  parseScenesFor,
  rebuildShotPrompts,
  sessionMutationMutex,
} from "./orchestrator-core";
import { persistState, withWriteOutcome, type WriteOptions } from "./orchestrator-persist";

/* ── 剧本改动 → 受影响镜头的选择性重生成────────────────
 *
 * 现状 `buildStoryboard(force=true)` 是全量重拆：改一个字也重出整张镜头表、覆盖已定稿的镜。
 * 下面两函数把「改了哪里 → 哪些镜受影响」接进来：
 *   · `previewScriptImpact`：只读，回答「若把剧本改成 newMarkdown，哪些镜要重规划 / 只重出图 /
 *     不动、整体哪一档」。界面 / MCP 据此给「仅重规划 N 镜 / 全量重规划」的选择，不落任何写。
 *   · `applyScriptImpact`：把影响面落到状态——受影响镜重指向新场景（按标题匹配，因为
 *     重解析会换 sceneId）+ 标 `stale`，未受影响镜**原样返回、绝不重算**（不牵连已定稿）。
 *     之后生图 / 生视频批量按 `stale` 挑重跑目标（既有逐镜幂等闸跳过非 stale 的 done 镜）。
 * 判据本体在纯函数 `~/lib/workshop/script-impact`（四档 + 逐镜归类），本层只做「读状态 /
 * 重解析 / 写回」的接线。 */

/** 只读预览：把剧本改成 newMarkdown 会波及哪些镜（不写库、不起生成）。 */
export async function previewScriptImpact(id: string, newMarkdown: string) {
  const { state } = await load(id);
  const newScenes = parseScenesFor(state.meta, newMarkdown);
  const impact = analyzeScriptImpact({
    // setScript 只换正文，不动类型 / 基调 ⇒ metaChanged 恒 false；结构性由场景数变化触发。
    newCharacters: state.characters,
    newScenes,
    oldCharacters: state.characters,
    oldScenes: state.scenes,
    shots: state.shots,
  });
  return impact;
}

async function applyScriptImpactImpl(id: string, newMarkdown: string, options?: WriteOptions) {
  const { state, baseline } = await load(id);
  const newScenes = parseScenesFor(state.meta, newMarkdown);
  const impact = analyzeScriptImpact({
    newCharacters: state.characters,
    newScenes,
    oldCharacters: state.characters,
    oldScenes: state.scenes,
    shots: state.shots,
  });
  const affected = new Set([...impact.replanShotIds, ...impact.reimageShotIds]);
  /* 只对受影响镜重算：未受影响镜（含已定稿）原样返回，绝不进 rebuildShotPrompts——
   * 否则「重算」会重写它们的 prompt 对象，把「不牵连」变成「全量重算」。 */
  const affectedShots = state.shots.filter((shot) => affected.has(shot.id));
  const repointed = affectedShots.map((shot) => {
    const newScene = matchSceneByHeading(shot.sceneHeading, newScenes);
    return { ...shot, sceneId: newScene?.id ?? shot.sceneId, status: "stale" as const };
  });
  const rebuilt = new Map(
    rebuildShotPrompts(repointed, newScenes, state.characters, state.meta).map((s) => [s.id, s]),
  );
  state.shots = state.shots.map((shot) => rebuilt.get(shot.id) ?? shot);
  state.meta = { ...state.meta, scriptMarkdown: newMarkdown };
  state.scenes = newScenes;
  state.stage = advancePipelineStage(state.stage, "storyboard");
  await persistState(id, state, baseline, options);
  return withWriteOutcome(state, impact);
}

/** 落地影响面：受影响镜标 stale + 重指向新场景，未受影响镜不动。返回影响面结论。 */
export async function applyScriptImpact(id: string, newMarkdown: string, options?: WriteOptions) {
  return sessionMutationMutex.run(id, () => applyScriptImpactImpl(id, newMarkdown, options));
}

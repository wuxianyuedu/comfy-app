// ── Workshop MCP 编排器（服务端流水线）────────────────────────
// 把工坊「脚本 → 角色 → 分镜 → 生图 → 生视频」5 阶段落为可复用服务端函数，
// 供 MCP 工具与（未来的）界面共享调用。仅依赖本目录下的本地模块 +
// 纯函数模块（script-parser / script-parse / prompt-builder），不触碰
// `server-only` / `~/env`，故 stdio 与 Next HTTP 双 transport 共用。
import { advancePipelineStage, type Character, type Shot } from "~/lib/workshop/types";
import {
  estimateRunCost,
  type CostUnitPrices,
  type RunEstimate,
} from "~/lib/production/cost-ledger";
import {
  normalizeProductionRun,
  planNextRunAction,
  REVIEW_MAX_RETRY,
  toRunView,
} from "~/lib/production/run-types";
import {
  runControlDecision,
  runStartDecision,
  type RunControlVerb,
  type RunStartInput,
} from "~/lib/production/run-control";
import { fireAndForget } from "~/lib/async/async-action";
import { parseIdeaToScenesDetailed } from "~/lib/workshop/script-parser";
import {
  buildExtractCharactersMessages,
  buildExtractShotsMessages,
  buildShotsFromEntries,
  mergeCharacterDrafts,
  parseExtractedCharacters,
  parseExtractedShots,
} from "~/lib/workshop/script-parse";
import {
  mutateProductionRun,
  readProductionRunRow,
  resolveOwnerUserId,
  writeProductionRun,
} from "./production-bridge";
import { prepareStartRunInput } from "./run-start-workflows";
import { completeWorkshopLLM, getWorkshopLLMConfig } from "./llm";
import { runWorkshopScriptBatches } from "./orchestrator-script-batches";
import * as repo from "./repository";
import {
  buildScriptMessages,
  load,
  rebuildCharacterPrompts,
  rebuildShotPrompts,
  sessionMutationMutex,
} from "./orchestrator-core";
import { bindEpisodeIfGiven } from "./orchestrator-visual-bible";
import type { WorkshopSessionState } from "./types";

// ── 阶段 0：会话与元信息 ───────────────────────────────────────

/** 会话创建的去重窗口与指纹账（见 createSession 内注释）。 */
const CREATE_DEDUP_TTL_MS = 5 * 60_000;
export type CreatedSession = { projectId: string; sessionId: string };
type CreateFingerprintEntry = { at: number; session: Promise<CreatedSession> };

function createFingerprintStore(): Map<string, CreateFingerprintEntry> {
  /* 进程级的那一格用不带下划线的键名（清账）：它只是 globalThis 上的一个私有槽，
   * 没有对外契约 —— 原来那两个前导下划线除了撞 `no-underscore-dangle` 没有别的作用。 */
  const g = globalThis as typeof globalThis & {
    workshopCreateDedupV1?: Map<string, CreateFingerprintEntry>;
  };
  g.workshopCreateDedupV1 ??= new Map();
  return g.workshopCreateDedupV1;
}

export async function createSession(input: repo.CreateSessionInput = {}): Promise<CreatedSession> {
  /* 重试去重：MCP 工具超时重试 / 模型对同一指令二次调用时，
   * 参数逐字相同——按参数指纹在短窗口内返回既有会话，不再重复建
   * 「会话 + 项目 + production」三件套。显式绑 projectId 的调用同样参与：
   * 重试重复绑定无害，返回同一会话。进程内 Map 即可（MCP 服务端单进程），
   * 挂 globalThis 与仓内其它单例同口径。 */
  const dedupKey = JSON.stringify([
    input.userId ?? null,
    input.projectId ?? null,
    input.title ?? "",
    input.type ?? "",
    input.tone ?? "",
    input.logline ?? "",
    input.idea ?? "",
    input.episodeId ?? null,
  ]);
  const store = createFingerprintStore();
  /* 机会性清理过期且未再命中的指纹：避免多样化/自动化
   * 创建流量下历史 key 永久驻留；只删已过 TTL 的条目，不影响窗口内复用语义。 */
  const now = Date.now();
  for (const [key, entry] of store.entries()) {
    if (now - entry.at >= CREATE_DEDUP_TTL_MS) {
      store.delete(key);
    }
  }
  const hit = store.get(dedupKey);
  if (hit !== undefined && now - hit.at < CREATE_DEDUP_TTL_MS) {
    /* 命中还要复核会话仍在：测试夹具会整库重置，生产侧也可能删会话；
     * 已消失的命中按未命中处理（重新创建）—— 去重不跨「会话已消失」。 */
    const created = await hit.session;
    const existing = await repo.getSession(created.sessionId);
    if (existing) {
      return created;
    }
    store.delete(dedupKey);
  }
  /* 先占位后创建：指纹在创建完成**之前**就写进账本，
   * 并发同参调用共享同一次创建（各拿到同一个 promise），不再各自建一套。
   * 创建失败要把占位撤掉，否则 TTL 窗口内的后续重试会拿到同一个 rejection。 */
  const session = Promise.resolve(repo.createSession(input));
  session.catch(() => {
    const current = store.get(dedupKey);
    if (current?.session === session) {
      store.delete(dedupKey);
    }
  });
  store.set(dedupKey, { at: Date.now(), session });
  return session;
}

export async function listSessions() {
  return repo.listSessions();
}

export async function getSession(id: string) {
  return repo.getSession(id);
}

export { publishLiveActivity } from "./orchestrator-activity";
import { withLiveActivity } from "./orchestrator-activity";

/** 读取绑定项目的 run 状态（供 MCP/CLI 可观测）：返回 run + 下一步动作。 */
export async function getRunStatus(id: string) {
  const state = await repo.getSession(id);
  if (!state) {
    throw new Error(`工坊会话不存在：${id}`);
  }
  if (!state.projectId) {
    return {
      projectId: null,
      run: normalizeProductionRun(null),
      action: { kind: "idle" as const },
    };
  }
  const row = await readProductionRunRow(state.projectId);
  const run = normalizeProductionRun(row?.run);
  const action = planNextRunAction(toRunView(row ?? null), run);
  return { projectId: state.projectId, run, action };
}

/** 引擎拉起的宿主能力读数：`kicked`=已 fire-and-forget 拉起推进循环；
 *  `unavailable`=当前宿主（stdio 纯 Node）加载不了 server-only 的引擎模块，
 *  run 已写回但不会自己推进，需要界面或 CLI 的下一次 start/resume/approve 推进。 */
export type EngineKick = "kicked" | "unavailable";

/** 控制动词写回后转入 running 时的引擎拉起：动态 import（不在模块图静态拉 server-only，
 *  stdio 宿主才会走到这里）。import 失败只降级 engineKick 读数，不影响写回。 */
async function kickEngineIfPossible(projectId: string): Promise<EngineKick> {
  try {
    const { advanceRunLoop } = await import("~/server/agent/run-engine");
    const owner = await resolveOwnerUserId(null);
    fireAndForget(advanceRunLoop(owner, projectId), () => undefined);
    return "kicked";
  } catch {
    return "unavailable";
  }
}

/** 启动 / 重启自主执行（MCP 复合工具薄封装 run.start）：与 tRPC run.start 共用
 *  `runStartDecision` 裁决与同一份 `production.run` 列；应用内宿主会拉起推进引擎。 */
export async function startRun(
  id: string,
  input: RunStartInput = {},
): Promise<{
  action: ReturnType<typeof planNextRunAction>;
  engineKick: EngineKick;
  projectId: string;
  run: ReturnType<typeof normalizeProductionRun>;
  wrote: boolean;
}> {
  const state = await repo.getSession(id);
  if (!state) {
    throw new Error(`工坊会话不存在：${id}`);
  }
  if (!state.projectId) {
    throw new Error("会话未绑定项目，没有 run 可启动");
  }
  const effectiveInput = await prepareStartRunInput(state.projectId, input);
  await bindEpisodeIfGiven(input.episodeId, state.projectId);
  const outcome = await mutateProductionRun(state.projectId, (current) =>
    runStartDecision(current, effectiveInput, "mcp"),
  );
  if (!outcome) {
    throw new Error("会话绑定的项目还没有生产数据（先在工坊产出内容再启动）");
  }
  const status = await getRunStatus(id);
  const engineKick = outcome.wrote ? await kickEngineIfPossible(state.projectId) : "unavailable";
  return {
    action: status.action,
    engineKick,
    projectId: state.projectId,
    run: outcome.next,
    wrote: outcome.wrote,
  };
}

export async function controlRun(
  id: string,
  verb: RunControlVerb,
  opts: { appendBudget?: number } = {},
): Promise<{
  action: ReturnType<typeof planNextRunAction>;
  engineKick: EngineKick;
  projectId: string | null;
  run: ReturnType<typeof normalizeProductionRun>;
  wrote: boolean;
}> {
  const state = await repo.getSession(id);
  if (!state) {
    throw new Error(`工坊会话不存在：${id}`);
  }
  if (!state.projectId) {
    throw new Error("会话未绑定项目，没有 run 可控制");
  }
  const row = await readProductionRunRow(state.projectId);
  const current = normalizeProductionRun(row?.run);
  const decision = runControlDecision(verb, current, opts);
  if (decision.noop) {
    return {
      action: planNextRunAction(toRunView(row ?? null), decision.run),
      engineKick: "unavailable",
      projectId: state.projectId,
      run: decision.run,
      wrote: false,
    };
  }
  const mod = verb === "approve" ? await import("./change-request") : null;
  await mod?.approveWorkshopRunPendingIfNeeded(state.projectId, current, "mcp");
  await writeProductionRun(state.projectId, decision.next);
  const action = planNextRunAction(toRunView(row ?? null), decision.next);
  const engineKick: EngineKick =
    decision.next.status === "running"
      ? await kickEngineIfPossible(state.projectId)
      : "unavailable";
  return { action, engineKick, projectId: state.projectId, run: decision.next, wrote: true };
}

/**
 * 执行前预估（只读）：按当前镜头数投影本集生成次数与费用（与事后归集共用 estimateRunCost）；
 * 生图次数含 gacha/reprompt 上界（REVIEW_MAX_RETRY）；不写库、不起生成，本机档按零按次成本如实落 null。
 */
export async function estimateRun(
  id: string,
  opts: {
    apiCallsPerGeneration: number;
    gpuSecondsPerImage: number;
    gpuSecondsPerVideo: number;
    localOnly?: boolean;
    prices: CostUnitPrices;
  },
): Promise<{
  estimate: RunEstimate;
  imageGenerations: number;
  shotCount: number;
  videoGenerations: number;
}> {
  const state = await repo.getSession(id);
  if (!state) {
    throw new Error(`工坊会话不存在：${id}`);
  }
  const shotCount = state.shots.length;
  // 每镜至少一张图；不合格最多再抽 REVIEW_MAX_RETRY 次 → 生图次数上界。
  const imageGenerations = shotCount * (1 + REVIEW_MAX_RETRY);
  const videoGenerations = shotCount;
  const gpuSeconds =
    imageGenerations * Math.max(opts.gpuSecondsPerImage, 0) +
    videoGenerations * Math.max(opts.gpuSecondsPerVideo, 0);
  const apiCalls = (imageGenerations + videoGenerations) * Math.max(opts.apiCallsPerGeneration, 0);
  const estimate = estimateRunCost(
    { apiCalls, gpuSeconds, localOnly: opts.localOnly === true },
    opts.prices,
  );
  return { estimate, imageGenerations, shotCount, videoGenerations };
}

export const deleteSession = (id: string) => repo.deleteSession(id);

export { setMeta } from "./orchestrator-visual-bible";

async function setIdeaImpl(id: string, idea: string) {
  const { state, baseline } = await load(id);
  state.idea = idea;
  await repo.updateState(id, state, baseline);
  return { idea: state.idea };
}

export async function setIdea(id: string, idea: string) {
  return sessionMutationMutex.run(id, () => setIdeaImpl(id, idea));
}

// ── 阶段 1：脚本 ───────────────────────────────────────────────

async function generateScriptImpl(id: string, force = false) {
  const { state, baseline } = await load(id);
  if (!state.idea.trim()) {
    throw new Error("请先设置 idea（灵感 / 梗概）再生成脚本");
  }
  /* 幂等闸：已有剧本时，重试 / 二次指令不再重跑 LLM（重复
   * token 消耗 + 整幅覆盖）；显式 force 才重新生成。 */
  if (
    !force &&
    state.meta.scriptMarkdown !== undefined &&
    state.meta.scriptMarkdown.trim() !== ""
  ) {
    return {
      script: state.meta.scriptMarkdown,
      sceneCount: state.scenes.length,
      scenes: state.scenes,
      skipped: true,
    };
  }
  const cfg = await getWorkshopLLMConfig();
  const script = await completeWorkshopLLM(cfg, buildScriptMessages(state.idea, state.meta));
  const parsed = parseIdeaToScenesDetailed(script, {
    title: state.meta.title,
    type: state.meta.type,
    tone: state.meta.tone,
    logline: state.meta.logline,
  });
  state.meta = { ...state.meta, scriptMarkdown: script };
  state.scenes = parsed.scenes;
  state.stage = advancePipelineStage(state.stage, "script");
  await repo.updateState(id, state, baseline);
  return {
    script,
    sceneCount: parsed.scenes.length,
    scenes: parsed.scenes,
    parseWarnings: parsed.parseWarnings,
  };
}

export async function generateScript(id: string, force = false) {
  return withLiveActivity(id, { kind: "generate_script", label: "正在生成剧本" }, () =>
    sessionMutationMutex.run(id, () => generateScriptImpl(id, force)),
  );
}

async function setScriptImpl(id: string, markdown: string, parse = true) {
  const { state, baseline } = await load(id);
  state.meta = { ...state.meta, scriptMarkdown: markdown };
  let parseWarnings: Array<string> = [];
  if (parse) {
    const parsed = parseIdeaToScenesDetailed(markdown, {
      title: state.meta.title,
      type: state.meta.type,
      tone: state.meta.tone,
      logline: state.meta.logline,
    });
    state.scenes = parsed.scenes;
    parseWarnings = parsed.parseWarnings;
  }
  state.stage = advancePipelineStage(state.stage, "script");
  await repo.updateState(id, state, baseline);
  return {
    scriptLength: markdown.length,
    sceneCount: state.scenes.length,
    scenes: state.scenes,
    ...(parseWarnings.length > 0 ? { parseWarnings } : {}),
  };
}

export async function setScript(id: string, markdown: string, parse = true) {
  return sessionMutationMutex.run(id, () => setScriptImpl(id, markdown, parse));
}

// ── 阶段 2：角色卡 ─────────────────────────────────────────────

async function extractCharactersImpl(id: string, force = false) {
  const { state, baseline } = await load(id);
  if (state.meta.scriptMarkdown === undefined || state.meta.scriptMarkdown.trim() === "") {
    throw new Error("请先生成 / 设置脚本再提取角色");
  }
  /* 幂等闸：已有角色卡时重复调用不再重跑 LLM 提取（合并本身
   * 按 name 幂等，但外部调用是重复消耗）；显式 force 才重跑。 */
  if (!force && state.characters.length > 0) {
    return {
      added: 0,
      skipped: state.characters.length,
      total: state.characters.length,
      characters: state.characters,
    };
  }
  const { items: drafts, notice } = await runWorkshopScriptBatches({
    script: state.meta.scriptMarkdown,
    buildMessages: (batch) =>
      buildExtractCharactersMessages(batch.text, {
        partLabel: batch.label,
        previousSummary: batch.previousSummary,
        projectType: state.meta.type,
      }),
    parse: parseExtractedCharacters,
  });
  const { list, added, skipped } = mergeCharacterDrafts(state.characters, drafts, []);
  state.characters = list;
  state.stage = advancePipelineStage(state.stage, "character");
  await repo.updateState(id, state, baseline);
  return { added, skipped, total: list.length, characters: list, notice };
}

export async function extractCharacters(id: string, force = false) {
  return withLiveActivity(id, { kind: "extract_characters", label: "正在提取角色" }, () =>
    sessionMutationMutex.run(id, () => extractCharactersImpl(id, force)),
  );
}

async function setCharactersImpl(id: string, characters: Array<Character>) {
  const { state, baseline } = await load(id);
  state.characters = rebuildCharacterPrompts(characters, state.meta);
  state.stage = advancePipelineStage(state.stage, "character");
  await repo.updateState(id, state, baseline);
  return state.characters;
}

export async function setCharacters(id: string, characters: Array<Character>) {
  return sessionMutationMutex.run(id, () => setCharactersImpl(id, characters));
}

// ── 阶段 3：分镜 ───────────────────────────────────────────────

async function buildStoryboardImpl(id: string, force = false) {
  const { state, baseline } = await load(id);
  if (state.meta.scriptMarkdown === undefined || state.meta.scriptMarkdown.trim() === "") {
    throw new Error("请先生成 / 设置脚本再拆分分镜");
  }
  /* 幂等闸：已有分镜时重复调用不再重跑 LLM；显式 force 才重拆。 */
  if (!force && state.shots.length > 0) {
    return { shotCount: state.shots.length, shots: state.shots, skipped: true };
  }
  const names = state.characters.map((c) => c.name);
  const { items: entries, notice } = await runWorkshopScriptBatches({
    script: state.meta.scriptMarkdown,
    buildMessages: (batch) =>
      buildExtractShotsMessages(batch.text, names, {
        partLabel: batch.label,
        previousSummary: batch.previousSummary,
        projectType: state.meta.type,
        tone: state.meta.tone,
      }),
    parse: parseExtractedShots,
  });
  const shots = rebuildShotPrompts(
    buildShotsFromEntries(entries, 0, state.scenes, state.characters),
    state.scenes,
    state.characters,
    state.meta,
  );
  state.shots = shots;
  state.stage = advancePipelineStage(state.stage, "storyboard");
  await repo.updateState(id, state, baseline);
  return { shotCount: shots.length, shots, notice };
}

export async function buildStoryboard(id: string, force = false) {
  return withLiveActivity(id, { kind: "plan_storyboard", label: "正在规划分镜" }, () =>
    sessionMutationMutex.run(id, () => buildStoryboardImpl(id, force)),
  );
}

async function setStoryboardImpl(id: string, shots: Array<Shot>) {
  const { state, baseline } = await load(id);
  state.shots = rebuildShotPrompts(shots, state.scenes, state.characters, state.meta);
  state.stage = advancePipelineStage(state.stage, "storyboard");
  await repo.updateState(id, state, baseline);
  return state.shots;
}

export async function setStoryboard(id: string, shots: Array<Shot>) {
  return sessionMutationMutex.run(id, () => setStoryboardImpl(id, shots));
}

export type { WorkshopSessionState };

/* 拆件：核心叶子 / 剧本影响 / 媒体编排三份原样再导出，
 * `~/server/workshop/orchestrator` 的导入面零改动。 */
export { deleteProject, rebuildCharacterPrompts, rebuildShotPrompts } from "./orchestrator-core";
export * from "./orchestrator-media";
export * from "./orchestrator-script-impact";

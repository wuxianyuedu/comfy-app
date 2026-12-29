// ── 工坊编排器的**共享叶子**（从 `orchestrator.ts` 拆出）─────────
// 提示词组装与派生（剧本系统提示 / 角色与镜头的 prompt 重算）、远端任务号解析、
// 会话读取与变更基线（`load`）、会话级写互斥、场景重解析。
// 这一份不 import 任何同族模块 —— 其余几份与入口都从这里取，方向单一无环。

// 供 MCP 工具与（未来的）界面共享调用。仅依赖本目录下的本地模块 +
// 纯函数模块（script-parser / script-parse / prompt-builder），不触碰
// `server-only` / `~/env`，故 stdio 与 Next HTTP 双 transport 共用。
import type { Character, ProjectMeta, Scene, Shot } from "~/lib/workshop/types";
import { parseIdeaToScenes } from "~/lib/workshop/script-parser";
import {
  buildCharacterNegative,
  buildCharacterPrompt,
  buildShotNegative,
  buildShotPrompt,
} from "~/lib/workshop/prompt-builder";
import { KeyedAsyncMutex } from "~/lib/async/async-mutex";
import { animeScriptGuidance } from "~/lib/workshop/storyboard-prompt";
import { resolveShotPrompt } from "~/lib/workshop/prompt-override";
/* 只用于 `Parameters<typeof …>`：核心叶子不直接调 LLM，消息形状取自它的签名。 */
import type { completeWorkshopLLM } from "./llm";
import * as repo from "./repository";
import type { WorkshopSessionState } from "./types";
import { recordValueWriteOutcome, stateWriteOutcome } from "./write-outcome";

const SCRIPT_SYSTEM = `你是漫剧编剧。把用户给出的灵感 / 梗概扩展成一份结构清晰、可直接用于分镜的剧本（Markdown）。
要求：分场景书写，每场用「场景N · 标题」起头，含地点 / 时间；动作行以「Δ」开头，
台词行以「V1 角色：台词」形式书写。中文，画面感强，节奏适合短视频。`;

export function buildScriptMessages(
  idea: string,
  meta: ProjectMeta,
): Parameters<typeof completeWorkshopLLM>[1] {
  const brief = [
    meta.tone ? `基调：${meta.tone}` : "",
    meta.logline ? `一句话梗概：${meta.logline}` : "",
    `灵感：${idea}`,
  ]
    .filter(Boolean)
    .join("\n");
  const animation = animeScriptGuidance(meta.type);
  return [
    {
      role: "system",
      content: animation
        ? `${SCRIPT_SYSTEM}

${animation}`
        : SCRIPT_SYSTEM,
    },
    { role: "user", content: brief },
  ];
}

// ── 纯函数：提示词重算（便于单测，无副作用）───────────────────

/** 依据角色卡字段重算 positive / negative 提示词（并进会话视觉圣经 / 负面尾巴）。 */
export function rebuildCharacterPrompts(
  characters: Array<Character>,
  meta?: ProjectMeta,
): Array<Character> {
  return characters.map((c) => ({
    ...c,
    positivePrompt: buildCharacterPrompt(c, undefined, meta),
    negativePrompt: buildCharacterNegative(c, undefined, meta),
  }));
}

/** 依据场景 / 角色重算每个镜头的 prompt / negativePrompt（并进视觉圣经 / 负面尾巴）。 */
export function rebuildShotPrompts(
  shots: Array<Shot>,
  scenes: Array<Scene>,
  characters: Array<Character>,
  meta?: ProjectMeta,
): Array<Shot> {
  return shots.map((shot) => {
    const scene = scenes.find((s) => s.id === shot.sceneId);
    const characterIds = new Set(shot.characterIds);
    const linked = characters.filter((c) => characterIds.has(c.id));
    return {
      ...shot,
      prompt: resolveShotPrompt(shot, buildShotPrompt(shot, scene, linked, undefined, meta)),
      negativePrompt: buildShotNegative(linked, undefined, meta),
    };
  });
}

export type WriteOptions = {
  /** 调用方读到的 updatedAt；与当前不一致时做三方合并 / 冲突拒绝。 */
  expectedUpdatedAt?: string | undefined;
};

/** 写回状态：只有带 expectedUpdatedAt 时才把选项传给 repo（保持既有调用形状）。 */
export async function persistState(
  id: string,
  state: WorkshopSessionState,
  baseline: WorkshopSessionState,
  options?: WriteOptions,
): Promise<void> {
  if (options?.expectedUpdatedAt === undefined) {
    await repo.updateState(id, state, baseline);
    return;
  }
  await repo.updateState(id, state, baseline, { expectedUpdatedAt: options.expectedUpdatedAt });
}

/** 把 repo 记在 state 上的 stale / updatedAt 读数挂到公开返回值上（MCP 层取回）。 */
export function withWriteOutcome<T>(state: WorkshopSessionState, value: T): T {
  recordValueWriteOutcome(value, stateWriteOutcome(state));
  return value;
}

export function extractRemoteTaskId(clipUrl: string | undefined): string | null {
  if (clipUrl === undefined) {
    return null;
  }
  return clipUrl.startsWith("task:") ? clipUrl.slice("task:".length) : null;
}

// ── 会话读写辅助 ───────────────────────────────────────────────

export async function load(
  id: string,
): Promise<{ baseline: WorkshopSessionState; state: WorkshopSessionState }> {
  const state = await repo.getSession(id);
  if (!state) {
    throw new Error(`工坊会话不存在：${id}`);
  }
  /* 变更基线：改动前的内容快照。updateState 按列与它比对，
   * 只把会话真正改过的列写进 production —— 慢 IO 期间界面改的其它列
   * （剧本 / 角色卡 / 镜头提示词…）不再被旧快照整列覆盖。 */
  const baseline = structuredClone(state);
  return { state, baseline };
}

/* 会话级写互斥：下面每个变更函数的形状都是
 * 「load 快照 →（数秒到数分钟的）外部调用 → updateState 整包写回」，
 * 快照在读与写之间会过期 —— 并发调用（MCP 超时重试与首叫在飞交叠、
 * 同时给两个镜头生图）会以各自的旧快照互相覆盖（后写者抹掉先写者
 * 已落库的产物），或双双通过幂等闸重复提交外部计费任务。updateState
 * 的 immediate 事务只串行化了「写段」；这里把整个读-改-写跨度按会话
 * id 串行化（进程内，MCP 服务端单进程），锁内的 load 拿到的永远是
 * 上一个变更落库后的最新状态，幂等闸因此真实生效。读路径（getSession /
 * listSessions）不进锁：界面读的是 production 权威内容，保持实时。
 * 锁内不得再调其它带锁编排函数（会排队等自己 → 死锁）。 */
export const sessionMutationMutex = new KeyedAsyncMutex();

export const deleteProject = (projectId: string, userId?: string | null) =>
  repo.deleteProject(projectId, userId);

/* 场景重解析：剧本正文 → 场景数组（的选择性重生成与 setScript 共用）。 */
export function parseScenesFor(meta: ProjectMeta, markdown: string): Array<Scene> {
  return parseIdeaToScenes(markdown, {
    title: meta.title,
    type: meta.type,
    tone: meta.tone,
    logline: meta.logline,
  });
}

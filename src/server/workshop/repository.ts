// ── Workshop MCP 会话持久化（repository）───────────────────────
// 纯函数 rowToState / stateToRow 不触碰 DB，便于单测；CRUD 走 workshopDb。
import { desc, eq, sql } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { asRecord } from "~/lib/is-record";
import { normalizeFilmOutputSpec } from "~/lib/film/film-output";
import { parseProjectType } from "~/lib/workshop/project-type";
import {
  isProjectType,
  type Character,
  type PipelineStageId,
  type ProjectType,
  type Scene,
  type Shot,
} from "~/lib/workshop/types";
import {
  episode,
  parseJsonColumn,
  production,
  season,
  series,
  workshopSession,
  type WorkshopSession,
  type WorkshopSessionInsert,
} from "~/server/db/schema";
import { deleteProjectCascadeWith } from "~/server/project/delete-project-cascade-core";
import { workshopDb } from "./db";
import {
  ensureProductionProject,
  readProductionContent,
  resolveOwnerUserId,
  writeContentToProductionWithOutcome,
  type SessionContent,
} from "./production-bridge";
import { lookupContentSnapshot, rememberContentSnapshot } from "./content-snapshot-cache";
import { updatedAtIso } from "./updated-at";
import { recordStateWriteOutcome } from "./write-outcome";
import type { WorkshopSessionState, WorkshopSessionSummary } from "./types";

const VALID_STAGES: ReadonlyArray<PipelineStageId> = [
  "script",
  "character",
  "storyboard",
  "shot_generation",
  "video_generation",
  "final_edit",
];

// JSON 列只判「是数组」这一层（元素形状由写入端保证，读侧 draft-integrity 判），
// 非数组回落 []。
function isSceneArray(v: unknown): v is Array<Scene> {
  return Array.isArray(v);
}
function isCharacterArray(v: unknown): v is Array<Character> {
  return Array.isArray(v);
}
function isShotArray(v: unknown): v is Array<Shot> {
  return Array.isArray(v);
}

export function isStage(v: unknown): v is PipelineStageId {
  return (
    /* SAFETY: 类型断言已复核 */
    typeof v === "string" && (VALID_STAGES as ReadonlyArray<string>).includes(v)
  );
}

/** 纯函数：内存状态 → 可写行（不含 id / 时间戳），便于单测。 */
export function stateToRow(state: WorkshopSessionState): Partial<WorkshopSessionInsert> {
  return {
    idea: state.idea,
    title: state.meta.title,
    type: state.meta.type,
    tone: state.meta.tone,
    logline: state.meta.logline,
    visualBible: state.meta.visualBible ?? "",
    negativeExtra: state.meta.negativeExtra ?? "",
    scriptMarkdown: state.meta.scriptMarkdown ?? "",
    scenes: state.scenes,
    characters: state.characters,
    shots: state.shots,
    stage: isStage(state.stage) ? state.stage : "script",
  };
}

/** 纯函数：状态 → production 内容面（桥写的字段集；idea / stage 不在其中）。 */
function contentOf(state: WorkshopSessionState): SessionContent {
  return {
    title: state.meta.title,
    type: state.meta.type,
    tone: state.meta.tone,
    logline: state.meta.logline,
    visualBible: state.meta.visualBible ?? "",
    negativeExtra: state.meta.negativeExtra ?? "",
    output: normalizeFilmOutputSpec(state.meta.output),
    scriptMarkdown: state.meta.scriptMarkdown ?? "",
    scenes: state.scenes,
    characters: state.characters,
    shots: state.shots,
  };
}

/** 纯函数：production 内容面覆写状态（绑定会话的权威读；行缺失时调用方不覆写）。 */
function applyContentToState(
  state: WorkshopSessionState,
  content: SessionContent,
): WorkshopSessionState {
  return {
    ...state,
    meta: {
      ...state.meta,
      title: content.title,
      // type 是外来字符串：不在词表回落 state.meta.type（既有回落口径）。
      type: isProjectType(content.type) ? content.type : state.meta.type,
      tone: content.tone,
      logline: content.logline,
      visualBible: content.visualBible,
      negativeExtra: content.negativeExtra,
      output: content.output,
      scriptMarkdown: content.scriptMarkdown,
    },
    scenes: content.scenes,
    characters: content.characters,
    shots: content.shots,
  };
}

/** 纯函数：行 → 内存状态，便于单测。 */
export function rowToState(row: WorkshopSession): WorkshopSessionState {
  return {
    idea: row.idea,
    meta: {
      title: row.title,
      // type 列是外来字符串：不在词表回落 "short_video"。
      type: isProjectType(row.type) ? row.type : "short_video",
      tone: row.tone,
      logline: row.logline,
      visualBible: row.visualBible,
      negativeExtra: row.negativeExtra,
      output: normalizeFilmOutputSpec(undefined),
      scriptMarkdown: row.scriptMarkdown,
    },
    scenes: isSceneArray(row.scenes) ? row.scenes : [],
    characters: isCharacterArray(row.characters) ? row.characters : [],
    shots: isShotArray(row.shots) ? row.shots : [],
    stage: isStage(row.stage) ? row.stage : "script",
    projectId: row.projectId ?? null,
  };
}

export type CreateSessionInput = {
  /** 可选：建会话 / 绑项目时直接把项目归到这一集（episode.id）。 */
  episodeId?: string | null | undefined;
  idea?: string | undefined;
  logline?: string | undefined;
  /** 可选：绑定界面侧**既有**项目（proj_* = production.id）。缺省新建一对
   * project + production 行；给了就必须存在且归属一致（桥的口径）。 */
  projectId?: string | null | undefined;
  title?: string | undefined;
  tone?: string | undefined;
  type?: string | undefined;
  userId?: string | null | undefined;
};

/** 把项目挂到集（唯一归属）：校验集归属与项目归属一致，已绑本项目则幂等。 */
export async function bindEpisodeToProject(input: {
  episodeId: string;
  ownerId?: string;
  projectId: string;
}): Promise<void> {
  const rows = await workshopDb
    .select({
      episodeProjectId: episode.projectId,
      seriesUserId: series.userId,
    })
    .from(episode)
    .innerJoin(season, eq(episode.seasonId, season.id))
    .innerJoin(series, eq(season.seriesId, series.id))
    .where(eq(episode.id, input.episodeId))
    .limit(1);
  const row = rows[0];
  if (!row) {
    throw new Error(`集不存在：${input.episodeId}`);
  }
  if (input.ownerId !== undefined && row.seriesUserId !== input.ownerId) {
    throw new Error(`集 ${input.episodeId} 不属于当前用户，拒绝挂载项目`);
  }
  const projectRows = await workshopDb
    .select({ userId: production.userId })
    .from(production)
    .where(eq(production.id, input.projectId))
    .limit(1);
  const projectRow = projectRows[0];
  if (!projectRow) {
    throw new Error(`项目尚无生产数据：${input.projectId}`);
  }
  if (projectRow.userId !== row.seriesUserId) {
    throw new Error("项目与集不属于同一用户，拒绝挂载");
  }
  if (row.episodeProjectId !== null && row.episodeProjectId !== input.projectId) {
    throw new Error(`集 ${input.episodeId} 已绑定其他项目：${row.episodeProjectId}`);
  }
  if (row.episodeProjectId === input.projectId) {
    return;
  }
  await workshopDb
    .update(episode)
    .set({ projectId: input.projectId })
    .where(eq(episode.id, input.episodeId));
}

type SessionMetaPatch = Partial<{
  logline: string;
  title: string;
  tone: string;
  type: ProjectType;
}>;

function pickSessionMetaPatch(
  input: CreateSessionInput,
  type: ProjectType | undefined,
): SessionMetaPatch {
  const patch: SessionMetaPatch = {};
  if (input.title !== undefined) {
    patch.title = input.title;
  }
  if (type !== undefined) {
    patch.type = type;
  }
  if (input.tone !== undefined) {
    patch.tone = input.tone;
  }
  if (input.logline !== undefined) {
    patch.logline = input.logline;
  }
  return patch;
}

/** 新建会话并绑一对 project + production；回包带真实 projectId，供 MCP / CLI 直接交接（proj_*）。 */
export async function createSession(
  input: CreateSessionInput = {},
): Promise<{ projectId: string; sessionId: string }> {
  const type = input.type === undefined ? undefined : parseProjectType(input.type);
  const id = createId();
  const title = input.title ?? "未命名工坊项目";
  // 桥：每个新会话创建即绑定一份界面真值（project + production），
  // 外部 AI 写的内容从第一刻起就在界面上可见（FR-AG-01③）。
  const ownerId = await resolveOwnerUserId(input.userId ?? null);
  const metaPatch = pickSessionMetaPatch(input, type);
  const projectId = await ensureProductionProject(input.projectId ?? null, ownerId, title);
  if (Object.keys(metaPatch).length > 0) {
    await workshopDb.update(production).set(metaPatch).where(eq(production.id, projectId));
  }
  if (input.episodeId !== undefined && input.episodeId !== null && input.episodeId !== "") {
    await bindEpisodeToProject({ episodeId: input.episodeId, ownerId, projectId });
  }
  const insert: WorkshopSessionInsert = {
    id,
    userId: input.userId ?? null,
    projectId,
    title,
    type: type ?? "short_video",
    tone: input.tone ?? "",
    logline: input.logline ?? "",
    idea: input.idea ?? "",
  };
  await workshopDb.insert(workshopSession).values(insert);
  return { projectId, sessionId: id };
}

export async function getSessionWithVersion(
  id: string,
): Promise<{ state: WorkshopSessionState; updatedAt: string } | null> {
  const rows = await workshopDb
    .select()
    .from(workshopSession)
    .where(eq(workshopSession.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) {
    return null;
  }
  let state = rowToState(row);
  let updatedAt = updatedAtIso(row.updatedAt) ?? new Date().toISOString();
  // 桥：绑定过的会话，内容权威读在 production——人在界面改了，
  // AI 下一次 get 读到的就是新的（FR-AG-01①「人改 AI 见」）。
  if (row.projectId !== null) {
    const content = await readProductionContent(row.projectId);
    if (content) {
      state = applyContentToState(state, content);
      const prodRows = await workshopDb
        .select({ updatedAt: production.updatedAt })
        .from(production)
        .where(eq(production.id, row.projectId))
        .limit(1);
      const prodUpdatedAt = updatedAtIso(prodRows[0]?.updatedAt);
      if (prodUpdatedAt !== null) {
        updatedAt = prodUpdatedAt;
      }
    }
  }
  state.updatedAt = updatedAt;
  const snapshot = contentOf(state);
  rememberContentSnapshot(`session:${id}`, updatedAt, snapshot);
  if (row.projectId !== null) {
    rememberContentSnapshot(`project:${row.projectId}`, updatedAt, snapshot);
  }
  return { state, updatedAt };
}

export async function getSession(id: string): Promise<WorkshopSessionState | null> {
  return (await getSessionWithVersion(id))?.state ?? null;
}

export async function listSessions(): Promise<Array<WorkshopSessionSummary>> {
  /* 列表只要摘要（summarize 只消费 id/title/长度/计数），内容 JSON 列
   * （idea / scriptMarkdown / scenes / characters / shots）整批拉回内存只留摘要
   * ——会话表没有清理路径、只增不减，列表随历史长度线性变慢。投影改按需取
   * 标量 + length() / json_array_length()；内容本体留给 getSession 的单行读。 */
  const rows = await workshopDb
    .select({
      id: workshopSession.id,
      userId: workshopSession.userId,
      projectId: workshopSession.projectId,
      title: workshopSession.title,
      type: workshopSession.type,
      tone: workshopSession.tone,
      logline: workshopSession.logline,
      stage: workshopSession.stage,
      ideaLength: sql<number>`length(${workshopSession.idea})`,
      scriptLength: sql<number>`length(${workshopSession.scriptMarkdown})`,
      sceneCount: sql<number>`json_array_length(${workshopSession.scenes})`,
      characterCount: sql<number>`json_array_length(${workshopSession.characters})`,
      shotCount: sql<number>`json_array_length(${workshopSession.shots})`,
      createdAt: workshopSession.createdAt,
      updatedAt: workshopSession.updatedAt,
    })
    .from(workshopSession)
    .orderBy(desc(workshopSession.updatedAt));
  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    projectId: row.projectId ?? null,
    title: row.title,
    type: row.type,
    tone: row.tone,
    logline: row.logline,
    stage: isStage(row.stage) ? row.stage : "script",
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    ideaLength: row.ideaLength ?? 0,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    scriptLength: row.scriptLength ?? 0,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    sceneCount: row.sceneCount ?? 0,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    characterCount: row.characterCount ?? 0,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    shotCount: row.shotCount ?? 0,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export type UpdateStateOptions = {
  /** 调用方读到的 updatedAt；给出且与当前不一致时做三方合并 / 冲突拒绝。 */
  expectedUpdatedAt?: string | undefined;
};

export async function updateState(
  id: string,
  state: WorkshopSessionState,
  /** 变更基线：会话加载时的状态快照。给出时 production 按列
   *  比对、只写会话真正改过的列（shots 按 shotId 叠加合并）——MCP 慢 IO 期间
   *  界面的并发改动不再被旧快照整列覆盖。 */
  baseline?: WorkshopSessionState,
  options: UpdateStateOptions = {},
): Promise<void> {
  await workshopDb.transaction(
    async (tx) => {
      /* 行存在性检查移入事务内：会话在慢 IO 期间被删时，
       * 在途变更不再把旧快照写进 production（原先事务外的检查 + 事务内
       * UPDATE 0 行会静默通过）。 */
      const rows = await tx
        .select()
        .from(workshopSession)
        .where(eq(workshopSession.id, id))
        .limit(1);
      const row = rows[0];
      if (!row) {
        return;
      }
      let projectId = row.projectId;
      if (projectId === null) {
        // 遗留会话（桥之前建的）首次写 → 桥接：以当前内容为初始值新建项目，
        // 此后与界面同一份真值；只读不写的遗留会话保持原样、不凭空长出项目。
        const ownerId = await resolveOwnerUserId(row.userId);
        projectId = await ensureProductionProject(null, ownerId, state.meta.title, tx);
      }
      const expectedUpdatedAt = options.expectedUpdatedAt;
      const callerBaseline =
        expectedUpdatedAt === undefined
          ? null
          : (lookupContentSnapshot(`project:${projectId}`, expectedUpdatedAt) ??
            lookupContentSnapshot(`session:${id}`, expectedUpdatedAt));
      const outcome = await writeContentToProductionWithOutcome(
        projectId,
        row.userId ?? (await resolveOwnerUserId(row.userId)),
        contentOf(state),
        tx,
        {
          baseline: baseline === undefined ? undefined : contentOf(baseline),
          options: {
            ...(callerBaseline === null ? {} : { callerBaseline }),
            ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }),
            ...(state.updatedAt === undefined ? {} : { writeVersion: state.updatedAt }),
          },
        },
      );
      // 会话行：idea / stage / projectId 是自己的权威字段；内容列写镜像，
      // 防「直接读表的人看到陈旧内容」的第二真值困惑（权威读始终在 production）。
      // 三方合并后内容以 outcome.content 为准，镜像也同步成合并后的内容。
      const mirrored = applyContentToState(state, outcome.content);
      const nextRow = stateToRow(mirrored);
      nextRow.scenes = parseJsonColumn("workshopSession.scenes", nextRow.scenes, id);
      nextRow.characters = parseJsonColumn("workshopSession.characters", nextRow.characters, id);
      nextRow.shots = parseJsonColumn("workshopSession.shots", nextRow.shots, id);
      await tx
        .update(workshopSession)
        .set({ ...nextRow, projectId })
        .where(eq(workshopSession.id, id));
      rememberContentSnapshot(`session:${id}`, outcome.updatedAt, outcome.content);
      rememberContentSnapshot(`project:${projectId}`, outcome.updatedAt, outcome.content);
      state.updatedAt = outcome.updatedAt;
      recordStateWriteOutcome(state, { stale: outcome.stale, updatedAt: outcome.updatedAt });
    },
    { behavior: "immediate" },
  );
}

export async function deleteSession(id: string): Promise<boolean> {
  const result = await workshopDb.delete(workshopSession).where(eq(workshopSession.id, id));
  // node:sqlite 的 sqlite-proxy run 结果给 changes（libsql ResultSet 的 rowsAffected 已随驱动退场）：
  // drizzle 的 SqliteRemoteResult 类型只声明 rows，故按驱动实际返回形状取一次；
  // 只有数字才认，外来/异常值按 0 回落。
  const changes = asRecord(result)?.["changes"];
  return (typeof changes === "number" ? changes : 0) > 0;
}

/** 删除项目及其全部附属行与磁盘产物（MCP `workshop_delete_project` 的出口）。
 *  与 tRPC `project.delete` 共用同一份级联核心，只是走纯 Node 可用的 `workshopDb`；
 *  归属口径与 `createSession` 一致：显式 userId 必须存在，缺省落本机最早创建的用户。 */
export async function deleteProject(projectId: string, userId?: string | null): Promise<boolean> {
  const ownerId = await resolveOwnerUserId(userId ?? null);
  return deleteProjectCascadeWith(workshopDb, ownerId, projectId);
}

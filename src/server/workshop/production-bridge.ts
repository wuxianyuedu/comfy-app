// ── 会话 ⇄ 界面真值桥（FR-AG-01③）────────────────────
// 会话绑定 proj_*（即 production.id），内容权威读在 production；`workshopSession` 内容列只是写时镜像，
// idea / stage / projectId 才是会话行的权威字段。本模块与 `./db` 一样直连 node:sqlite、复用同一份 Drizzle schema
// （表是同一批），因 `~/lib/core` 带 `import "server-only"`，在 MCP stdio / 纯 Node 进程里会抛错。归属：
// userId 可空（外部 AI 通常不带），显式给时必须存在，缺省落本机最早创建的用户；遗留会话（projectId 为 NULL）首次写时桥接，只读保持原读法。
import { and, asc, eq, inArray } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";

import { normalizeFilmOutputSpec } from "~/lib/film/film-output";
import {
  EMPTY_WORKFLOW_DEFAULTS,
  normalizeProjectWorkflowDefaults,
  type ProjectWorkflowDefaults,
} from "~/lib/production/workflow-defaults";
import { normalizeProductionRun, type ProductionRun } from "~/lib/production/run-types";
import type { Character, Scene, Shot } from "~/lib/workshop/types";
import { production, project, user, workflowTemplate, type Production } from "~/server/db/schema";
import { parseJsonColumn } from "~/server/db/json-columns";
import { workshopDb } from "./db";
import type { SessionContent, WorkshopExecutor } from "./production-bridge-types";

export type { SessionContent, WorkshopExecutor } from "./production-bridge-types";

// JSON 列只判「是数组」这一层（元素形状由写入端保证，读侧 draft-integrity 判；
// 认不出就丢等于静默删数据），非数组回落 []。
function isSceneArray(v: unknown): v is Array<Scene> {
  return Array.isArray(v);
}
function isCharacterArray(v: unknown): v is Array<Character> {
  return Array.isArray(v);
}
function isShotArray(v: unknown): v is Array<Shot> {
  return Array.isArray(v);
}

/** 解析会话内容的归属用户：显式 id 必须存在；缺省取本机最早的账号（确定性）。 */
export async function resolveOwnerUserId(explicit: string | null): Promise<string> {
  if (explicit !== null && explicit !== "") {
    const found = await workshopDb
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, explicit))
      .limit(1);
    if (!found[0]) {
      throw new Error(`userId 不存在：${explicit}（归属用户必须在应用内已存在）`);
    }
    return explicit;
  }
  const first = await workshopDb
    .select({ id: user.id })
    .from(user)
    .orderBy(asc(user.createdAt))
    .limit(1);
  const owner = first[0]?.id;
  if (owner === undefined) {
    throw new Error(
      "本机还没有任何用户：先在应用内完成一次登录 / 初始化，MCP 会话才有归属（production 行需要 userId）",
    );
  }
  return owner;
}

/** 建 / 绑定项目：给 projectId 就校验存在与归属（缺失的 production 行补建）；
 *  不给就新建 proj_* 的 project + production 两行。返回最终 projectId。
 * `executor`：由事务入口（updateState 的 immediate 事务）传入，
 *  读写都走事务里的连接（§18.10.1 的同一条纪律）。 */
export async function ensureProductionProject(
  projectId: string | null,
  ownerId: string,
  title: string,
  executor?: WorkshopExecutor,
): Promise<string> {
  const exec = executor ?? workshopDb;
  if (projectId !== null && projectId !== "") {
    const rows = await exec.select().from(project).where(eq(project.id, projectId)).limit(1);
    const proj = rows[0];
    if (!proj) {
      throw new Error(`项目不存在：${projectId}（projectId 须来自界面的项目列表，不能凭空写）`);
    }
    if (proj.userId !== ownerId) {
      throw new Error(
        `项目 ${projectId} 归属用户 ${proj.userId}，与会话归属 ${ownerId} 冲突，拒绝绑定`,
      );
    }
    await ensureProductionRow(projectId, ownerId, title, exec);
    return projectId;
  }
  const id = `proj_${createId()}`;
  await exec.insert(project).values({ id, userId: ownerId, name: title });
  await exec.insert(production).values({ id, userId: ownerId, title });
  return id;
}

/** production 行缺失时补一行（绑定 UI 侧「只建过画布、没进过工坊」的项目）。
 * 单语句 `onConflictDoNothing`：ensure 语义 = 重复执行成功且
 *  无害；先查后插在并发首存（MCP 桥接与工坊保存赛跑）会同抢主键让后到者 500。 */
async function ensureProductionRow(
  projectId: string,
  ownerId: string,
  title: string,
  executor?: WorkshopExecutor,
): Promise<void> {
  const exec = executor ?? workshopDb;
  await exec
    .insert(production)
    .values({ id: projectId, userId: ownerId, title })
    .onConflictDoNothing({ target: production.id });
}

export {
  diffContentAgainstBaseline,
  mergeShotsById,
  writeContentToProduction,
  writeContentToProductionWithOutcome,
} from "./production-bridge-write";
export type { BridgeWriteOptions, BridgeWriteOutcome } from "./production-bridge-write";

/** run 状态读取所需的最小列集（与 `~/lib/production/run-types` 的 `ProductionLike`
 *  同形：规划器只看这几列，不碰内容列之外的字段）。此类型从 schema 的 `Production`
 *  派生，列类型只有一处出处。 */
export type ProductionRunRow = {
  characters: Production["characters"];
  progress: Production["progress"];
  run: Production["run"];
  scriptMarkdown: Production["scriptMarkdown"];
  scriptReview: Production["scriptReview"];
  shots: Production["shots"];
  workflowDefaults?: Production["workflowDefaults"];
};

/** 只读读取绑定项目的 run 状态 + 规划器所需列（MCP 纯 Node 宿主路径）。
 *  与 `readProductionContent` 同一条 `workshopDb` 通道、同一份 schema，刻意不经
 *  `~/lib/core/repository-production` —— 那个模块带 `server-only`，stdio / HTTP
 *  两个入口加载期就 throw。行不存在（被外部删掉）返回 null，调用方按缺省 run 处理。 */
export async function readProductionRunRow(projectId: string): Promise<ProductionRunRow | null> {
  const rows = await workshopDb
    .select({
      characters: production.characters,
      progress: production.progress,
      run: production.run,
      scriptMarkdown: production.scriptMarkdown,
      scriptReview: production.scriptReview,
      shots: production.shots,
      workflowDefaults: production.workflowDefaults,
    })
    .from(production)
    .where(eq(production.id, projectId))
    .limit(1);
  return rows[0] ?? null;
}

/** 读项目级默认工作流（纯 Node 通道）；行不存在返回 null，由调用方沿用「先有生产数据」的错误。 */
export async function readProductionWorkflowDefaults(
  projectId: string,
): Promise<ProjectWorkflowDefaults | null> {
  const rows = await workshopDb
    .select({ workflowDefaults: production.workflowDefaults })
    .from(production)
    .where(eq(production.id, projectId))
    .limit(1);
  return rows[0] ? normalizeProjectWorkflowDefaults(rows[0].workflowDefaults) : null;
}

export async function readProjectWorkflowDefaultsByProjectId(
  projectId: string,
): Promise<ProjectWorkflowDefaults> {
  const rows = await workshopDb
    .select({ workflowDefaults: production.workflowDefaults })
    .from(production)
    .where(eq(production.id, projectId))
    .limit(1);
  return rows[0]
    ? normalizeProjectWorkflowDefaults(rows[0].workflowDefaults)
    : { ...EMPTY_WORKFLOW_DEFAULTS };
}

export async function getProjectOwnerByProjectId(
  projectId: string,
): Promise<{ id: string; name: string; userId: string } | null> {
  const rows = await workshopDb
    .select({ id: project.id, name: project.name, userId: project.userId })
    .from(project)
    .where(eq(project.id, projectId))
    .limit(1);
  return rows[0] ?? null;
}

export async function getOwnedWorkflowTemplateById(args: {
  userId: string;
  workflowId: string;
}): Promise<{ id: string; name: string; taskType: string } | null> {
  const rows = await workshopDb
    .select({
      id: workflowTemplate.id,
      name: workflowTemplate.name,
      taskType: workflowTemplate.taskType,
    })
    .from(workflowTemplate)
    .where(and(eq(workflowTemplate.id, args.workflowId), eq(workflowTemplate.userId, args.userId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function upsertProjectWorkflowDefaultsByProjectId(args: {
  defaults: ProjectWorkflowDefaults;
  projectId: string;
  projectName: string;
  userId: string;
}): Promise<void> {
  const now = new Date();
  const updated = await workshopDb
    .update(production)
    .set({ workflowDefaults: args.defaults, updatedAt: now })
    .where(and(eq(production.id, args.projectId), eq(production.userId, args.userId)))
    .returning({ id: production.id });
  if (!updated[0]) {
    await workshopDb.insert(production).values({
      id: args.projectId,
      userId: args.userId,
      title: args.projectName,
      type: "short-drama",
      scriptMarkdown: "",
      workflowDefaults: args.defaults,
      createdAt: now,
      updatedAt: now,
    });
  }
}

/** 在给定用户的工作流库里筛出「存在、启用且属于该用户」的模板 id。 */
export async function findUsableWorkflowIds(
  userId: string,
  ids: ReadonlyArray<string>,
): Promise<Array<string>> {
  const unique = [...new Set(ids.filter((id) => id !== ""))];
  if (unique.length === 0) {
    return [];
  }
  const rows = await workshopDb
    .select({ id: workflowTemplate.id })
    .from(workflowTemplate)
    .where(
      and(
        eq(workflowTemplate.userId, userId),
        eq(workflowTemplate.enabled, true),
        inArray(workflowTemplate.id, unique),
      ),
    );
  return rows.map((row) => row.id);
}

/** 原子读-改-写 run 列（MCP 复合工具启动 run 用）：事务内重读当前 run，
 *  调用方给 next 才写回；行不存在返回 null。与 run 控制路由同一字段所有权。 */
export async function mutateProductionRun(
  projectId: string,
  mutate: (current: ProductionRun) => { next: ProductionRun } | null,
): Promise<{ current: ProductionRun; next: ProductionRun; wrote: boolean } | null> {
  return workshopDb.transaction(
    async (tx) => {
      const rows = await tx
        .select({ run: production.run })
        .from(production)
        .where(eq(production.id, projectId))
        .limit(1);
      const row = rows[0];
      if (!row) {
        return null;
      }
      const current = normalizeProductionRun(row.run);
      const decision = mutate(current);
      if (decision === null) {
        return { current, next: current, wrote: false };
      }
      const updated = await tx
        .update(production)
        .set({
          run: parseJsonColumn("production.run", decision.next, projectId),
          updatedAt: new Date(),
        })
        .where(eq(production.id, projectId))
        .returning({ id: production.id });
      return { current, next: decision.next, wrote: updated.length > 0 };
    },
    { behavior: "immediate" },
  );
}

/** 只写 run 列（MCP 分阶段工具的活性上报），不动内容字段 —— 字段所有权与
 *  `~/lib/core/repository-production.updateRunByProjectId` 同一口径：run 由 run 控制面
 *  与 MCP 活性上报写，工坊自动保存写内容列，两条路互不覆盖。返回值 = 是否命中一行。 */
export async function writeProductionRun(
  projectId: string,
  run: Production["run"],
): Promise<boolean> {
  const rows = await workshopDb
    .update(production)
    .set({ run: parseJsonColumn("production.run", run, projectId), updatedAt: new Date() })
    .where(eq(production.id, projectId))
    .returning({ id: production.id });
  return rows.length > 0;
}

/** 读会话绑定项目的内容面；行不存在（被外部删掉）返回 null，调用方回落会话行。 */
export async function readProductionContent(projectId: string): Promise<SessionContent | null> {
  const rows = await workshopDb
    .select()
    .from(production)
    .where(eq(production.id, projectId))
    .limit(1);
  const row: Production | undefined = rows[0];
  if (!row) {
    return null;
  }
  return {
    title: row.title,
    type: row.type,
    tone: row.tone,
    logline: row.logline,
    visualBible: row.visualBible,
    negativeExtra: row.negativeExtra,
    output: normalizeFilmOutputSpec(row.output),
    scriptMarkdown: row.scriptMarkdown,
    scenes: isSceneArray(row.scenes) ? row.scenes : [],
    characters: isCharacterArray(row.characters) ? row.characters : [],
    shots: isShotArray(row.shots) ? row.shots : [],
  };
}

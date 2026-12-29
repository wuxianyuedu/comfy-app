// ── 会话 ⇄ 界面真值桥（FR-AG-01③）────────────────────
// 会话绑定 proj_*（即 production.id），内容权威读在 production；`workshopSession` 内容列只是写时镜像，
// idea / stage / projectId 才是会话行的权威字段。本模块与 `./db` 一样直连 node:sqlite、复用同一份 Drizzle schema
// （表是同一批），因 `~/lib/core` 带 `import "server-only"`，在 MCP stdio / 纯 Node 进程里会抛错。归属：
// userId 可空（外部 AI 通常不带），显式给时必须存在，缺省落本机最早创建的用户；遗留会话（projectId 为 NULL）首次写时桥接，只读保持原读法。
import { and, asc, eq, inArray } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";

import { normalizeFilmOutputSpec } from "~/lib/film/film-output";
import { syncProductionEntities } from "~/lib/core/production-entities";
import { jsonEquals } from "~/lib/production/json-equals";
import {
  normalizeProjectWorkflowDefaults,
  type ProjectWorkflowDefaults,
} from "~/lib/production/workflow-defaults";
import { normalizeProductionRun, type ProductionRun } from "~/lib/production/run-types";
import type { Character, Scene, Shot } from "~/lib/workshop/types";
import { production, project, user, workflowTemplate, type Production } from "~/server/db/schema";
import { parseJsonColumn, type JsonColumnType } from "~/server/db/json-columns";
import { workshopDb } from "./db";
import { auditBridgeSave, bridgeContentOf } from "./production-bridge-audit";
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

/** 会话内容列 → production 行的列值（不含 id / userId / 时间戳）。 */
function contentColumns(
  content: SessionContent,
  rowId: string,
): {
  characters: Array<unknown>;
  logline: string;
  negativeExtra: string;
  output: JsonColumnType<"production.output">;
  scenes: Array<unknown>;
  scriptMarkdown: string;
  shots: Array<unknown>;
  title: string;
  tone: string;
  type: string;
  visualBible: string;
} {
  return {
    title: content.title,
    type: content.type,
    tone: content.tone,
    logline: content.logline,
    visualBible: content.visualBible,
    negativeExtra: content.negativeExtra,
    output: parseJsonColumn("production.output", content.output, rowId),
    scriptMarkdown: content.scriptMarkdown,
    scenes: parseJsonColumn("production.scenes", content.scenes, rowId),
    characters: parseJsonColumn("production.characters", content.characters, rowId),
    shots: parseJsonColumn("production.shots", content.shots, rowId),
  };
}

/** shots 按 shotId 叠加合并：当前 production 为底，会话态逐 id
 *  覆盖 / 追加——慢 IO 期间界面新增的镜头（不在会话态里）得以保留，会话改过的
 *  镜头按锁内后写生效。 */
export function mergeShotsById(current: Array<Shot>, mine: Array<Shot>): Array<Shot> {
  const merged = [...current];
  const indexById = new Map<string, number>();
  merged.forEach((shot, index) => indexById.set(shot.id, index));
  for (const shot of mine) {
    const at = indexById.get(shot.id);
    if (at === undefined) {
      indexById.set(shot.id, merged.length);
      merged.push(shot);
    } else {
      merged[at] = shot;
    }
  }
  return merged;
}

/** 逐列与基线比对：只把会话真正改过的列放进补丁——慢 IO 期间
 *  界面改动的其它列（剧本 / 角色卡 / 镜头提示词…）不再被旧快照整列覆盖。
 *  shots 改过时按 shotId 与当前 production 叠加合并，而非整列替换。
 *  `current` 是写前 production 的内容面（行缺失传 null）。返回空补丁 = 相对
 *  基线无变化（调用方跳过 UPDATE）。 */
export function diffContentAgainstBaseline(
  baseline: SessionContent,
  next: SessionContent,
  current: SessionContent | null,
): Partial<SessionContent> {
  const patch: Partial<SessionContent> = {};
  if (next.title !== baseline.title) {
    patch.title = next.title;
  }
  if (next.type !== baseline.type) {
    patch.type = next.type;
  }
  if (next.tone !== baseline.tone) {
    patch.tone = next.tone;
  }
  if (next.logline !== baseline.logline) {
    patch.logline = next.logline;
  }
  if (next.visualBible !== baseline.visualBible) {
    patch.visualBible = next.visualBible;
  }
  if (next.negativeExtra !== baseline.negativeExtra) {
    patch.negativeExtra = next.negativeExtra;
  }
  if (!jsonEquals(next.output, baseline.output)) {
    patch.output = next.output;
  }
  if (next.scriptMarkdown !== baseline.scriptMarkdown) {
    patch.scriptMarkdown = next.scriptMarkdown;
  }
  if (!jsonEquals(next.scenes, baseline.scenes)) {
    patch.scenes = next.scenes;
  }
  if (!jsonEquals(next.characters, baseline.characters)) {
    patch.characters = next.characters;
  }
  if (!jsonEquals(next.shots, baseline.shots)) {
    patch.shots = mergeShotsById(current?.shots ?? [], next.shots);
  }
  return patch;
}

/** 把会话内容写进 production。**只写内容列**——进度 / run / 评审是另外的字段
 *  所有者（画布 / run 引擎 / 评审器），桥不碰；行缺失时整行新建（带归属）。
 *  `executor` 供事务入口传入。
 * `baseline`：会话加载时的内容快照。给出时按列比对、只写
 *  会话真正改过的列（shots 按 shotId 叠加合并），并跳过「无变化」的写——
 *  MCP 慢 IO 期间界面的并发改动不再被旧快照整列覆盖。缺省整包写（兼容）。 */
export async function writeContentToProduction(
  projectId: string,
  fallbackOwnerId: string,
  content: SessionContent,
  executor?: WorkshopExecutor,
  baseline?: SessionContent,
): Promise<void> {
  const exec = executor ?? workshopDb;
  const existingRows = await exec
    .select()
    .from(production)
    .where(eq(production.id, projectId))
    .limit(1);
  const existingRow = existingRows[0];
  if (baseline === undefined) {
    const values = {
      id: projectId,
      userId: fallbackOwnerId,
      ...contentColumns(content, projectId),
    };
    await exec
      .insert(production)
      .values(values)
      .onConflictDoUpdate({
        target: production.id,
        set: contentColumns(content, projectId),
      });
    await syncProductionEntities(exec, projectId, {
      scenes: content.scenes,
      shots: content.shots,
    });
    await auditBridgeSave({
      after: content,
      before: existingRow ? bridgeContentOf(existingRow) : null,
      exec,
      projectId,
    });
    return;
  }
  const currentRows = await exec
    .select()
    .from(production)
    .where(eq(production.id, projectId))
    .limit(1);
  const currentRow = currentRows[0];
  if (currentRow === undefined) {
    /* 行缺失（被外部删掉）：整行新建，无历史可覆盖。 */
    await exec
      .insert(production)
      .values({
        id: projectId,
        userId: fallbackOwnerId,
        ...contentColumns(content, projectId),
      })
      .onConflictDoNothing({ target: production.id });
    await syncProductionEntities(exec, projectId, {
      scenes: content.scenes,
      shots: content.shots,
    });
    await auditBridgeSave({
      after: content,
      before: null,
      exec,
      projectId,
    });
    return;
  }
  const currentContent: SessionContent = bridgeContentOf(currentRow);
  const patch = diffContentAgainstBaseline(baseline, content, currentContent);
  if (Object.keys(patch).length === 0) {
    return;
  }
  const checked: Partial<typeof production.$inferInsert> = { ...patch };
  if (patch.scenes !== undefined) {
    checked.scenes = parseJsonColumn("production.scenes", patch.scenes, projectId);
  }
  if (patch.characters !== undefined) {
    checked.characters = parseJsonColumn("production.characters", patch.characters, projectId);
  }
  if (patch.shots !== undefined) {
    checked.shots = parseJsonColumn("production.shots", patch.shots, projectId);
  }
  if (patch.output !== undefined) {
    checked.output = parseJsonColumn("production.output", patch.output, projectId);
  }
  await exec.update(production).set(checked).where(eq(production.id, projectId));
  if (patch.scenes !== undefined || patch.shots !== undefined) {
    await syncProductionEntities(exec, projectId, {
      ...(patch.scenes === undefined ? {} : { scenes: patch.scenes }),
      ...(patch.shots === undefined ? {} : { shots: patch.shots }),
    });
  }
  await auditBridgeSave({
    after: content,
    before: currentContent,
    patch,
    exec,
    projectId,
  });
}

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

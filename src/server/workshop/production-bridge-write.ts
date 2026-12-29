// ── 工坊桥内容写入（从 production-bridge.ts 拆出，守住单文件行数上限）──
// 负责 production 内容列的整包 / 基线差分写入、乐观并发三方合并与 stale 读数。
import { desc, eq } from "drizzle-orm";

import { syncProductionEntities } from "~/lib/core/production-entities";
import { jsonEquals } from "~/lib/production/json-equals";
import type { Shot } from "~/lib/workshop/types";
import { auditLog, production } from "~/server/db/schema";
import { parseJsonColumn, type JsonColumnType } from "~/server/db/json-columns";
import { workshopDb } from "./db";
import { auditBridgeSave, bridgeContentOf } from "./production-bridge-audit";
import type { SessionContent, WorkshopExecutor } from "./production-bridge-types";
import { nextUpdatedAt, updatedAtIso } from "./updated-at";
import {
  formatConflictMessage,
  mergeContentForWrite,
  WriteConflictError,
  type WriteConflict,
} from "./write-merge";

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
export type BridgeWriteOptions = {
  /** 调用方读到的版本快照（expectedUpdatedAt 冲突检测的 base）。 */
  callerBaseline?: SessionContent | null | undefined;
  /** 调用方读到的 updatedAt；与当前不一致时做三方比对。 */
  expectedUpdatedAt?: string | undefined;
  /** 本次写入开始前 load 到的版本（用于无 expectedUpdatedAt 时的 stale 读数）。 */
  writeVersion?: string | undefined;
};

export type BridgeWriteOutcome = {
  content: SessionContent;
  stale: boolean;
  updatedAt: string;
};

async function latestBridgeActor(
  exec: WorkshopExecutor,
  projectId: string,
): Promise<string | null> {
  try {
    const rows = await exec
      .select({ actorId: auditLog.actorId })
      .from(auditLog)
      .where(eq(auditLog.projectId, projectId))
      .orderBy(desc(auditLog.createdAt))
      .limit(10);
    const peer = rows.find((row) => row.actorId !== null && row.actorId !== "workshop-bridge");
    return peer?.actorId ?? rows[0]?.actorId ?? null;
  } catch {
    /* catch-ignore: 读不到最近 actor 不影响冲突判据，仅少一条归因提示 */
    return null;
  }
}

async function conflictErrorOf(input: {
  conflicts: Array<WriteConflict>;
  currentUpdatedAt: string;
  exec: WorkshopExecutor;
  expectedUpdatedAt: string;
  projectId: string;
}): Promise<WriteConflictError> {
  const actor = await latestBridgeActor(input.exec, input.projectId);
  return new WriteConflictError(
    formatConflictMessage({
      actor,
      conflicts: input.conflicts,
      currentUpdatedAt: input.currentUpdatedAt,
      expectedUpdatedAt: input.expectedUpdatedAt,
    }),
    input.conflicts,
  );
}

export type BridgeWriteContext = {
  baseline?: SessionContent | undefined;
  options?: BridgeWriteOptions | undefined;
};

export async function writeContentToProduction(
  projectId: string,
  fallbackOwnerId: string,
  content: SessionContent,
  executor?: WorkshopExecutor,
  baseline?: SessionContent,
): Promise<void> {
  await writeContentCore({
    projectId,
    fallbackOwnerId,
    content,
    executor,
    baseline,
  });
}

/** 与 writeContentToProduction 同一写面，另回传合并后的内容、stale 读数与新 updatedAt。 */
export async function writeContentToProductionWithOutcome(
  projectId: string,
  fallbackOwnerId: string,
  content: SessionContent,
  executor?: WorkshopExecutor,
  context: BridgeWriteContext = {},
): Promise<BridgeWriteOutcome> {
  return writeContentCore({
    projectId,
    fallbackOwnerId,
    content,
    executor,
    baseline: context.baseline,
    options: context.options,
  });
}

async function writeWholeContent(input: {
  content: SessionContent;
  exec: WorkshopExecutor;
  existingRow: typeof production.$inferSelect | undefined;
  fallbackOwnerId: string;
  overwrite: boolean;
  projectId: string;
}): Promise<BridgeWriteOutcome> {
  const { content, existingRow, exec, fallbackOwnerId, overwrite, projectId } = input;
  const now = nextUpdatedAt(existingRow?.updatedAt);
  const insert = exec.insert(production).values({
    id: projectId,
    userId: fallbackOwnerId,
    ...contentColumns(content, projectId),
    updatedAt: now,
  });
  if (overwrite) {
    await insert.onConflictDoUpdate({
      target: production.id,
      set: { ...contentColumns(content, projectId), updatedAt: now },
    });
  } else {
    await insert.onConflictDoNothing({ target: production.id });
  }
  await syncProductionEntities(exec, projectId, {
    scenes: content.scenes,
    shots: content.shots,
  });
  await auditBridgeSave({
    after: content,
    before: overwrite && existingRow ? bridgeContentOf(existingRow) : null,
    exec,
    projectId,
  });
  return { content, stale: false, updatedAt: now.toISOString() };
}

async function resolveExpectedMerge(input: {
  baseline: SessionContent;
  content: SessionContent;
  currentContent: SessionContent;
  currentUpdatedAt: string;
  exec: WorkshopExecutor;
  options: BridgeWriteOptions;
  projectId: string;
  stale: boolean;
}): Promise<{ baseline: SessionContent; content: SessionContent; stale: boolean }> {
  const { baseline, content, currentContent, currentUpdatedAt, exec, options, projectId, stale } =
    input;
  const expected = options.expectedUpdatedAt;
  if (expected === undefined || expected === currentUpdatedAt) {
    return { baseline, content, stale };
  }
  const callerBaseline = options.callerBaseline ?? null;
  if (callerBaseline === null) {
    throw await conflictErrorOf({
      conflicts: [
        {
          objectId: "session",
          objectType: "session",
          summary: "取不到 expectedUpdatedAt 对应的基线快照，请先重读 workshop_get_session",
        },
      ],
      currentUpdatedAt,
      exec,
      expectedUpdatedAt: expected,
      projectId,
    });
  }
  const merged = mergeContentForWrite(callerBaseline, currentContent, content);
  if (merged.conflicts.length > 0) {
    throw await conflictErrorOf({
      conflicts: merged.conflicts,
      currentUpdatedAt,
      exec,
      expectedUpdatedAt: expected,
      projectId,
    });
  }
  return { baseline: currentContent, content: merged.content, stale: true };
}

function buildCheckedPatch(
  patch: Partial<SessionContent>,
  projectId: string,
  nextDate: Date,
): Partial<typeof production.$inferInsert> {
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
  checked.updatedAt = nextDate;
  return checked;
}

async function syncChangedEntities(
  exec: WorkshopExecutor,
  projectId: string,
  patch: Partial<SessionContent>,
): Promise<void> {
  if (patch.scenes === undefined && patch.shots === undefined) {
    return;
  }
  await syncProductionEntities(exec, projectId, {
    ...(patch.scenes === undefined ? {} : { scenes: patch.scenes }),
    ...(patch.shots === undefined ? {} : { shots: patch.shots }),
  });
}

async function writeContentCore(input: {
  baseline?: SessionContent | undefined;
  content: SessionContent;
  executor?: WorkshopExecutor | undefined;
  fallbackOwnerId: string;
  options?: BridgeWriteOptions | undefined;
  projectId: string;
}): Promise<BridgeWriteOutcome> {
  const { projectId, fallbackOwnerId, content, executor, baseline, options = {} } = input;
  const exec = executor ?? workshopDb;
  const existingRows = await exec
    .select()
    .from(production)
    .where(eq(production.id, projectId))
    .limit(1);
  const existingRow = existingRows[0];
  if (baseline === undefined) {
    return writeWholeContent({
      content,
      existingRow,
      exec,
      fallbackOwnerId,
      overwrite: true,
      projectId,
    });
  }
  const currentRows = await exec
    .select()
    .from(production)
    .where(eq(production.id, projectId))
    .limit(1);
  const currentRow = currentRows[0];
  if (currentRow === undefined) {
    /* 行缺失（被外部删掉）：整行新建，无历史可覆盖。 */
    return writeWholeContent({
      content,
      existingRow,
      exec,
      fallbackOwnerId,
      overwrite: false,
      projectId,
    });
  }
  const currentContent: SessionContent = bridgeContentOf(currentRow);
  const currentUpdatedAt = updatedAtIso(currentRow.updatedAt) ?? new Date().toISOString();
  const resolved = await resolveExpectedMerge({
    baseline,
    content,
    currentContent,
    currentUpdatedAt,
    exec,
    options,
    projectId,
    stale: options.writeVersion !== undefined && options.writeVersion !== currentUpdatedAt,
  });
  const patch = diffContentAgainstBaseline(resolved.baseline, resolved.content, currentContent);
  if (Object.keys(patch).length === 0) {
    return { content: resolved.content, stale: resolved.stale, updatedAt: currentUpdatedAt };
  }
  const nextDate = nextUpdatedAt(currentRow.updatedAt);
  const checked = buildCheckedPatch(patch, projectId, nextDate);
  await exec.update(production).set(checked).where(eq(production.id, projectId));
  await syncChangedEntities(exec, projectId, patch);
  await auditBridgeSave({
    after: resolved.content,
    before: currentContent,
    patch,
    exec,
    projectId,
  });
  return { content: resolved.content, stale: resolved.stale, updatedAt: nextDate.toISOString() };
}

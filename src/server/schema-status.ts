// ── 库结构状态（/api/schema、MCP initialize / 写工具守卫共用）──────────────
// 启动链路把同步结果写进 log/current/tools/schema-sync.json；这里把它翻成
// 一个只读状态对象，并把「stale / missing / syncing 时该怎么办」收成同一份文案，
// 避免 MCP 说明、工具报错、API 路由各说各话。
import fs from "node:fs";
import path from "node:path";

import { probeWorkshopSchema, type WorkshopSchemaProbe } from "~/lib/db-schema-ready";
import { isRecord } from "~/lib/is-record";
import { SCHEMA_SYNC_STATUS_FILE } from "~/lib/log/log-paths";

export const SCHEMA_SYNC_PHASES = [
  "syncing",
  "ready",
  "synced",
  "missing",
  "stale",
  "unknown",
] as const;

export type SchemaSyncPhase = (typeof SCHEMA_SYNC_PHASES)[number];

export type SchemaSyncStatus = {
  at?: string;
  canPush: boolean;
  detail?: string | null;
  ok: boolean;
  phase: SchemaSyncPhase;
};

export type SchemaStatusOptions = {
  canPush?: boolean;
  databaseUrl?: string;
  root?: string;
  statusFile?: string;
};

function isSchemaSyncPhase(value: unknown): value is SchemaSyncPhase {
  return (SCHEMA_SYNC_PHASES as ReadonlyArray<unknown>).includes(value);
}

function unknownStatus(canPush: boolean): SchemaSyncStatus {
  return { ok: false, phase: "unknown", canPush };
}

/** 读取状态文件并补上静态能力位 canPush；读不到 / 坏文件回落 unknown（不是抛错）。 */
export function readSchemaStatus(options: SchemaStatusOptions = {}): SchemaSyncStatus {
  const root = options.root ?? process.cwd();
  const statusFile =
    options.statusFile ??
    (options.root === undefined
      ? SCHEMA_SYNC_STATUS_FILE
      : path.join(root, "log", "current", "tools", "schema-sync.json"));
  const canPush = options.canPush ?? fs.existsSync(path.join(root, "scripts", "db", "db-sync.mjs"));
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(statusFile, "utf8"));
    if (!isRecord(parsed) || !isSchemaSyncPhase(parsed["phase"])) {
      return unknownStatus(canPush);
    }
    const status: SchemaSyncStatus = { ok: true, canPush, phase: parsed["phase"] };
    if (parsed["detail"] === null || typeof parsed["detail"] === "string") {
      status.detail = parsed["detail"];
    }
    if (typeof parsed["at"] === "string") {
      status.at = parsed["at"];
    }
    return status;
  } catch {
    return unknownStatus(canPush);
  }
}

/** `GET /api/schema` 的读数原文，供错误文案 / initialize 说明逐字展示。 */
export function formatSchemaStatusReadout(status: SchemaSyncStatus): string {
  return `GET /api/schema 读数：${JSON.stringify(status)}`;
}

function actionableSyncHint(status: SchemaSyncStatus): string {
  if (status.canPush) {
    return "需要人在界面底部状态栏点「立即同步」并确认一次（或运行 pnpm db:push）";
  }
  return "当前环境没有同步执行件（桌包常见），需要人在终端运行 pnpm db:push 后重试";
}

/**
 * 把库结构状态翻成「能不能写 / 不能写时怎么办」。
 * 返回 null = 可写；否则返回可直接展示给 AI / 人的可行动错误。
 * 判据顺序：状态文件的非就绪相位优先（stale 时即使哨兵表在也拦），
 * 文件 unknown/ready 时再以现场探测的 workshop 关键表兜底。
 */
export function schemaWriteBlockMessage(
  status: SchemaSyncStatus,
  probe?: WorkshopSchemaProbe,
): string | null {
  const readout = formatSchemaStatusReadout(status);
  switch (status.phase) {
    case "stale": {
      const detail = status.detail ? `原因：${status.detail}。` : "";
      return (
        `库结构陈旧（schema stale）：写剧本 / 分镜会失败，工具已拒绝写入以免留下半写入数据。` +
        `${detail}${actionableSyncHint(status)}，同步完成后重试。${readout}`
      );
    }
    case "missing": {
      const detail = status.detail ? `原因：${status.detail}。` : "";
      return (
        `库结构未就绪（schema missing）：写剧本 / 分镜会失败，工具已拒绝写入。` +
        `${detail}${actionableSyncHint(status)}，同步完成后重试。${readout}`
      );
    }
    case "syncing": {
      return `数据库结构正在同步中（schema syncing）：写工具暂时不可用，请等状态变为 ready 后重试。${readout}`;
    }
    default: {
      break;
    }
  }
  if (probe !== undefined && probe.state !== "ready") {
    const missing =
      probe.missingTables.length > 0
        ? `缺少表：${probe.missingTables.join("、")}`
        : "库文件读不到或不是 SQLite 数据库";
    return (
      `库结构未就绪（schema not ready）：写剧本 / 分镜会失败，工具已拒绝写入；${missing}。` +
      `${actionableSyncHint(status)}，同步完成后重试。${readout}`
    );
  }
  return null;
}

/** 写工具前置守卫：未就绪直接抛出可行动错误（MCP SDK 会转成 isError 结果）。 */
export function assertWorkshopSchemaWritable(options: SchemaStatusOptions = {}): void {
  const status = readSchemaStatus(options);
  const probe = probeWorkshopSchema(options.databaseUrl);
  const message = schemaWriteBlockMessage(status, probe);
  if (message !== null) {
    throw new Error(message);
  }
}

/** 在静态 SERVER_INSTRUCTIONS 末尾追加「当前库结构状态」一节。 */
export function buildSchemaAwareInstructions(
  baseInstructions: string,
  status: SchemaSyncStatus,
): string {
  const readout = formatSchemaStatusReadout(status);
  const detail = status.detail ? `原因：${status.detail}。` : "";
  let notice: string;
  switch (status.phase) {
    case "stale": {
      notice =
        `【当前库结构状态：stale】写剧本 / 分镜会失败，需要人在界面底部状态栏点「立即同步」确认一次` +
        `（或运行 pnpm db:push），同步完成后再调用写工具。${detail}${readout}`;
      break;
    }
    case "missing": {
      notice =
        `【当前库结构状态：missing】数据库表还没建，写剧本 / 分镜会失败；` +
        `${actionableSyncHint(status)}，同步完成后再调用写工具。${detail}${readout}`;
      break;
    }
    case "syncing": {
      notice = `【当前库结构状态：syncing】数据库结构正在后台同步，写工具会暂时拒绝写入，请稍后重试。${readout}`;
      break;
    }
    case "ready":
    case "synced": {
      notice = `【当前库结构状态：${status.phase}】写工具可用。${readout}`;
      break;
    }
    default: {
      notice = `【当前库结构状态：unknown】读不到同步状态文件；写工具会在调用时现场探测库结构。${readout}`;
    }
  }
  return `${baseInstructions}\n\n${notice}`;
}

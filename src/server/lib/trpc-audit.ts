import "server-only";

import { eq } from "drizzle-orm";

import { isRecord } from "~/lib/is-record";
import { db } from "~/server/db";
import { production, project, workshopSession } from "~/server/db/schema";
import { logger } from "~/server/lib/logger";
import { auditWith, type AuditActorType, type AuditEvent } from "./audit-core";

const SENSITIVE_KEY = /(?:password|secret|token|api[-_]?key|authorization|cookie)/i;
const MAX_AUDIT_TEXT = 20_000;

function clipText(text: string): string {
  if (text.length <= MAX_AUDIT_TEXT) {
    return text;
  }
  return `${text.slice(0, MAX_AUDIT_TEXT)}…[truncated ${text.length - MAX_AUDIT_TEXT}]`;
}

function sanitize(value: unknown, depth = 0): unknown {
  if (typeof value === "string") {
    return clipText(value);
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (depth > 6) {
    return "[depth]";
  }
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((item) => sanitize(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = SENSITIVE_KEY.test(key) ? "[redacted]" : sanitize(item, depth + 1);
  }
  return out;
}

/** 变更前后的项目快照（脱敏后的扁平记录）。 */
export type Snapshot = Record<string, unknown>;

export async function resolveMutationProjectId(input: unknown): Promise<string | null> {
  if (!isRecord(input)) {
    return null;
  }
  const rec = input;
  if (typeof rec["projectId"] === "string" && rec["projectId"] !== "") {
    return rec["projectId"];
  }
  if (typeof rec["sessionId"] === "string" && rec["sessionId"] !== "") {
    const rows = await db
      .select({ projectId: workshopSession.projectId })
      .from(workshopSession)
      .where(eq(workshopSession.id, rec["sessionId"]))
      .limit(1);
    return rows[0]?.projectId ?? null;
  }
  return null;
}

async function captureSnapshot(projectId: string | null): Promise<Snapshot | null> {
  if (!projectId) {
    return null;
  }
  const [projectRows, prodRows] = await Promise.all([
    db
      .select({ id: project.id, name: project.name })
      .from(project)
      .where(eq(project.id, projectId))
      .limit(1),
    db
      .select({
        title: production.title,
        type: production.type,
        tone: production.tone,
        logline: production.logline,
        visualBible: production.visualBible,
        scriptMarkdown: production.scriptMarkdown,
        scriptReview: production.scriptReview,
        scenes: production.scenes,
        characters: production.characters,
        shots: production.shots,
        run: production.run,
      })
      .from(production)
      .where(eq(production.id, projectId))
      .limit(1),
  ]);
  const p = prodRows[0];
  if (!projectRows[0] && !p) {
    return null;
  }
  if (!p) {
    return { project: projectRows[0] };
  }
  const runRec = p.run;
  return {
    project: projectRows[0] ?? null,
    title: p.title,
    type: p.type,
    tone: p.tone,
    logline: p.logline,
    visualBible: p.visualBible,
    scriptMarkdown: p.scriptMarkdown,
    scriptReview: p.scriptReview,
    scenes: p.scenes,
    characters: p.characters,
    shots: p.shots,
    runStatus: runRec["status"] ?? null,
    runStage: runRec["stage"] ?? null,
    runApprovalMode: runRec["approvalMode"] ?? null,
    runId: runRec["runId"] ?? null,
    runAwaitingStage: runRec["awaitingStage"] ?? null,
  };
}

function diffSnapshots(
  before: Snapshot | null,
  after: Snapshot | null,
): { after: Snapshot | null; before: Snapshot | null } {
  if (!before || !after) {
    return { before, after };
  }
  const changedBefore: Snapshot = {};
  const changedAfter: Snapshot = {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      changedBefore[key] = before[key];
      changedAfter[key] = after[key];
    }
  }
  return { before: changedBefore, after: changedAfter };
}

type MutationAuditPlan = {
  action: string;
  event: AuditEvent;
  meta: Record<string, unknown>;
  objectId: string;
  objectType: string;
  skip?: boolean;
};

function pathObjectId(path: string, input: Record<string, unknown>, projectId: string | null) {
  for (const key of ["userId", "shotId", "characterId", "episodeId", "id", "sessionId"]) {
    const value = input[key];
    if (typeof value === "string" && value !== "") {
      return value;
    }
  }
  return projectId ?? path;
}

/** share / changeRequest 由各自服务写专用审计，通用中间件不再重复记 record_*。 */
function hasServiceAudit(namespace: string): boolean {
  return namespace === "changeRequest" || namespace === "share";
}

function classifySpecialMutation(
  path: string,
  projectId: string | null,
  input: Record<string, unknown>,
  objectType: string,
  objectId: string,
): MutationAuditPlan | null {
  if (path === "rbac.assignRole" || path === "rbac.revokeRole") {
    return {
      event: "role_changed",
      action: path.endsWith("assignRole") ? "role_assigned" : "role_revoked",
      objectType: "role_assignment",
      objectId: typeof input["userId"] === "string" ? input["userId"] : objectId,
      meta: {
        path,
        role: input["role"] ?? null,
        scopeId: input["scopeId"] ?? "",
        scopeType: input["scopeType"] ?? null,
        targetUserId: input["userId"] ?? null,
      },
    };
  }
  if (path === "project.delete") {
    return {
      event: "project_deleted",
      action: "delete",
      objectType: "project",
      objectId: projectId ?? objectId,
      meta: { path },
    };
  }
  const [namespace = path, verb = ""] = path.split(".");
  if (namespace === "run") {
    const eventByVerb: Record<string, AuditEvent> = {
      start: "run_started",
      pause: "run_paused",
      resume: "run_resumed",
      approve: "run_approved",
      cancel: "run_cancelled",
    };
    const event = eventByVerb[verb];
    if (event) {
      return {
        event,
        action: verb,
        objectType: "run",
        objectId: projectId ?? objectId,
        meta: { path, project: projectId },
      };
    }
  }
  if (hasServiceAudit(namespace)) {
    /* share.create / share.revoke 由分享服务写专用 share_* 审计（带权限档 / 水印 / 过期时间）；
     * changeRequest 已有专用事件，通用中间件这里只做跳过。 */
    return {
      event: "record_updated",
      action: verb,
      objectType,
      objectId,
      meta: { path },
      skip: true,
    };
  }
  return null;
}

const ACTION_RULES: Array<{ action: string; event: AuditEvent; pattern: RegExp }> = [
  { pattern: /delete|remove|revoke/, event: "record_deleted", action: "delete" },
  { pattern: /approve|accept/, event: "record_approved", action: "approve" },
  { pattern: /reject|deny/, event: "record_rejected", action: "reject" },
  { pattern: /create|add|new|start/, event: "record_created", action: "create" },
];

function classifyMutation(
  path: string,
  projectId: string | null,
  input: Record<string, unknown>,
): MutationAuditPlan {
  const [namespace = path, verb = ""] = path.split(".");
  const objectType = namespace;
  const objectId = pathObjectId(path, input, projectId);
  const special = classifySpecialMutation(path, projectId, input, objectType, objectId);
  if (special) {
    return special;
  }
  const lowered = `${namespace}.${verb}`.toLowerCase();
  const matched = ACTION_RULES.find((rule) => rule.pattern.test(lowered));
  if (matched) {
    return {
      event: matched.event,
      action: matched.action,
      objectType,
      objectId,
      meta: { path },
    };
  }
  return {
    event: "record_updated",
    action: "update",
    objectType,
    objectId,
    meta: { path },
  };
}

export async function prepareMutationAudit(rawInput: unknown): Promise<{
  before: Snapshot | null;
  projectId: string | null;
}> {
  const projectId = await resolveMutationProjectId(rawInput).catch(() => null);
  const before = await captureSnapshot(projectId).catch(() => null);
  return { projectId, before };
}

export async function auditTrpcMutation(params: {
  headers: Headers;
  path: string;
  prepared: { before: Snapshot | null; projectId: string | null };
  rawInput: unknown;
  result: { ok: boolean };
  userId: string;
}): Promise<void> {
  const input = isRecord(params.rawInput) ? params.rawInput : {};
  try {
    const projectId = params.prepared.projectId;
    const plan = classifyMutation(params.path, projectId, input);
    if (plan.skip) {
      return;
    }
    const before = params.prepared.before;
    const after = await captureSnapshot(projectId);
    const diff = diffSnapshots(before, after);
    const hasSnapshotDiff = diff.before !== null && Object.keys(diff.before).length > 0;
    const actorType: AuditActorType = "human";
    await auditWith(db, {
      event: plan.event,
      userId: params.userId,
      ip: params.headers.get("x-forwarded-for") ?? "unknown",
      meta: {
        path: params.path,
        project: projectId,
        ...plan.meta,
        ...(hasSnapshotDiff ? {} : { input: sanitize(params.rawInput) }),
      },
      details: {
        actorType,
        actorId: params.userId,
        action: plan.action,
        objectType: plan.objectType,
        objectId: plan.objectId,
        projectId,
        before: hasSnapshotDiff ? diff.before : null,
        after: hasSnapshotDiff ? diff.after : sanitize(params.rawInput),
        outcome: "applied",
      },
    });
  } catch (error: unknown) {
    logger.error({ error, path: params.path }, "trpc_audit_write_failed");
  }
}

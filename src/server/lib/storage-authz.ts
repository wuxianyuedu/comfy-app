/**
 * 共享存储的应用层授权（FR-TM-06）：以系列为最小授权单位。
 * 读取产物 URL / CAS 哈希、导出项目包、创建分享链接与导入项目包前，统一解析产物归属链，
 * 复用 `rbac-enforce` 的角色矩阵；无权限或跨系列引用一律拒绝，并由调用方写 `permission_denied` 审计。
 * 单用户本机形态（无 teamMember 行）仍由「对象归属人」放行：产物归属他人时不再自动放行。
 */
import "server-only";

import { hasPermission, type RbacAction, type RbacResource, type RbacRole } from "~/lib/auth/rbac";
import { audit } from "~/server/lib/audit";
import { decideRole } from "~/server/lib/rbac-enforce";
import type { RbacScope } from "~/server/lib/rbac-scopes";
import { collectCandidates, buildArtifactRef } from "./storage-artifact-candidates";
import { indexArtifactContext, loadArtifactContext } from "./storage-authz-context";
import {
  StorageAccessDeniedError,
  type ArtifactAccessDecision,
  type ArtifactCandidate,
  type ArtifactContext,
  type ProjectAccessDecision,
  type StorageAuthorizer,
} from "./storage-authz-types";

export { StorageAccessDeniedError };
export type {
  ArtifactAccessDecision,
  ProjectAccessDecision,
  StorageAuthorizer,
} from "./storage-authz-types";

function scopeOfProject(
  ctx: ArtifactContext,
  projectId: string | null,
): { episodeId: string | null; seriesId: string | null } {
  if (projectId === null) {
    return { episodeId: null, seriesId: null };
  }
  return {
    episodeId: ctx.episodeByProject.get(projectId) ?? null,
    seriesId: ctx.projectSeries.get(projectId) ?? null,
  };
}

function scopesForCandidate(ctx: ArtifactContext, candidate: ArtifactCandidate): Array<RbacScope> {
  const scopes: Array<RbacScope> = [];
  if (candidate.projectId !== null) {
    scopes.push({ type: "project", id: candidate.projectId });
    const scope = scopeOfProject(ctx, candidate.projectId);
    if (scope.episodeId !== null) {
      scopes.push({ type: "episode", id: scope.episodeId });
    }
    if (scope.seriesId !== null) {
      scopes.push({ type: "series", id: scope.seriesId });
    }
    return scopes;
  }
  if (candidate.seriesId !== null) {
    scopes.push({ type: "series", id: candidate.seriesId });
  }
  return scopes;
}

function resourceForAction(action: RbacAction): RbacResource {
  return action === "view" ? "project" : "asset";
}

function evaluateCandidate(
  ctx: ArtifactContext,
  candidate: ArtifactCandidate,
  action: RbacAction,
  userId: string,
  resourceOverride?: RbacResource,
): { allowed: boolean; role: RbacRole | null } {
  if (candidate.ownerUserId === userId) {
    return { allowed: true, role: "director" };
  }
  if (ctx.assignments === null) {
    return { allowed: false, role: null };
  }
  const scopes = scopesForCandidate(ctx, candidate);
  const resource = resourceOverride ?? resourceForAction(action);
  if (scopes.length === 0) {
    const global = ctx.assignments.find(
      (assignment) =>
        assignment.scopeType === "global" && hasPermission(assignment.role, resource, action),
    );
    return global ? { allowed: true, role: global.role } : { allowed: false, role: null };
  }
  const decision = decideRole({
    action,
    assignments: ctx.assignments,
    ownerUserId: candidate.ownerUserId,
    resource,
    scopes,
    userId,
  });
  return { allowed: decision.allowed, role: decision.role };
}

function candidateMatchesTarget(
  candidate: ArtifactCandidate,
  target: { projectId: string | null; seriesId: string | null },
): boolean {
  if (target.projectId !== null && candidate.projectId === target.projectId) {
    return true;
  }
  return target.seriesId !== null && candidate.seriesId === target.seriesId;
}

function isSpecificCandidate(candidate: ArtifactCandidate): boolean {
  return candidate.projectId !== null || candidate.seriesId !== null;
}

function chooseDecisionOwner(
  candidates: ReadonlyArray<ArtifactCandidate>,
  target: { projectId: string | null; seriesId: string | null },
): { projectId: string | null; seriesId: string | null } {
  const matched = candidates.find((candidate) => candidateMatchesTarget(candidate, target));
  const picked = matched ?? candidates.find(isSpecificCandidate) ?? candidates[0];
  return {
    projectId: picked?.projectId ?? target.projectId,
    seriesId: picked?.seriesId ?? target.seriesId,
  };
}

function checkCrossSeries(
  ctx: ArtifactContext,
  candidates: ReadonlyArray<ArtifactCandidate>,
  target: { projectId: string | null; seriesId: string | null },
  userId: string,
): ArtifactAccessDecision | null {
  if (target.projectId === null && target.seriesId === null) {
    return null;
  }
  const specific = candidates.filter(isSpecificCandidate);
  const foreign = specific.filter((candidate) => !candidateMatchesTarget(candidate, target));
  const hasCompatible = candidates.some(
    (candidate) => !isSpecificCandidate(candidate) || candidateMatchesTarget(candidate, target),
  );
  if (foreign.length === 0 || hasCompatible) {
    return null;
  }
  const owner = chooseDecisionOwner(foreign, target);
  const foreignCandidate = foreign[0];
  const evaluated =
    foreignCandidate === undefined
      ? { role: null }
      : evaluateCandidate(ctx, foreignCandidate, "view", userId);
  return {
    allowed: false,
    projectId: owner.projectId,
    reason: "cross_series",
    role: evaluated.role,
    seriesId: owner.seriesId,
  };
}

function evaluateArtifact(
  ctx: ArtifactContext,
  url: string,
  target: { projectId?: string | null; seriesId?: string | null } | undefined,
  action: RbacAction,
  userId: string,
): ArtifactAccessDecision {
  const ref = buildArtifactRef(url);
  const candidates = collectCandidates(ctx, ref);
  if (candidates.length === 0) {
    return {
      allowed: true,
      projectId: target?.projectId ?? null,
      reason: "unattributed",
      role: null,
      seriesId: target?.seriesId ?? null,
    };
  }
  const projectId = target?.projectId ?? null;
  const seriesId =
    target?.seriesId ?? (projectId === null ? null : (ctx.projectSeries.get(projectId) ?? null));
  const effectiveTarget = { projectId, seriesId };
  const cross = checkCrossSeries(ctx, candidates, effectiveTarget, userId);
  if (cross !== null) {
    return cross;
  }
  for (const candidate of candidates) {
    const evaluated = evaluateCandidate(ctx, candidate, action, userId);
    if (evaluated.allowed) {
      const picked = chooseDecisionOwner([candidate], effectiveTarget);
      return {
        allowed: true,
        projectId: picked.projectId,
        reason: candidate.ownerUserId === userId ? "allowed_owner" : "allowed_assignment",
        role: evaluated.role,
        seriesId: picked.seriesId,
      };
    }
  }
  const owner = chooseDecisionOwner(candidates, effectiveTarget);
  const first = candidates[0];
  const evaluated =
    first === undefined
      ? { allowed: false, role: null }
      : evaluateCandidate(ctx, first, action, userId);
  return {
    allowed: false,
    projectId: owner.projectId,
    reason: "forbidden",
    role: evaluated.role,
    seriesId: owner.seriesId,
  };
}

function evaluateProject(
  ctx: ArtifactContext,
  projectId: string,
  action: RbacAction,
  userId: string,
  resource?: RbacResource,
): ProjectAccessDecision {
  const projectRow = ctx.projectById.get(projectId);
  const productionRow = ctx.productions.find((row) => row.id === projectId);
  const seriesId = ctx.projectSeries.get(projectId) ?? null;
  if (!projectRow && !productionRow) {
    return {
      allowed: false,
      exists: false,
      ownerUserId: null,
      projectId,
      reason: "not_found",
      role: null,
      seriesId: null,
    };
  }
  const ownerUserId = projectRow?.userId ?? productionRow?.userId ?? null;
  const candidate: ArtifactCandidate = {
    kind: "project",
    ownerUserId,
    projectId,
    seriesId,
    sourceId: projectId,
  };
  const evaluated = evaluateCandidate(ctx, candidate, action, userId, resource);
  return {
    allowed: evaluated.allowed,
    exists: true,
    ownerUserId,
    projectId,
    reason:
      evaluated.allowed && ownerUserId === userId
        ? "allowed_owner"
        : evaluated.allowed
          ? "allowed_assignment"
          : "forbidden",
    role: evaluated.role,
    seriesId,
  };
}

/** 按用户加载一次授权上下文（批量校验产物时复用，避免逐个 URL 重查归属表）。 */
export async function createStorageAuthzContext(userId: string): Promise<StorageAuthorizer> {
  const ctx = indexArtifactContext(await loadArtifactContext(userId));
  return {
    checkArtifact: (url, target, action = "view") =>
      evaluateArtifact(ctx, url, target, action, userId),
    checkProject: (projectId, action = "view", resource) =>
      evaluateProject(ctx, projectId, action, userId, resource),
    seriesIdForProject: (projectId) => ctx.projectSeries.get(projectId) ?? null,
  };
}

/** 写 FR-TM-04 审计通道的 `permission_denied` 事件（拒绝原因进 meta，不吞失败）。 */
export async function auditPermissionDenied(args: {
  action: string;
  headers: Headers;
  objectId: string;
  objectType: string;
  path: string;
  projectId?: string | null;
  reason: string;
  role?: string | null;
  userId: string;
}): Promise<void> {
  const meta = {
    action: args.action,
    path: args.path,
    project: args.projectId ?? null,
    reason: args.reason,
    role: args.role ?? "none",
    userId: args.userId,
  };
  await audit(
    "permission_denied",
    { headers: args.headers, session: { user: { id: args.userId } } },
    meta,
    {
      action: args.action,
      actorId: args.userId,
      actorType: "human",
      objectId: args.objectId,
      objectType: args.objectType,
      outcome: "denied",
      projectId: args.projectId ?? null,
    },
  );
}

/** 导出 / 导入 / 分享前统一校验一个产物；越权写 permission_denied 并抛出错误。 */
export async function enforceArtifactAccess(args: {
  action?: RbacAction;
  auditPath: string;
  authorizer: StorageAuthorizer;
  headers: Headers;
  target?: { projectId?: string | null; seriesId?: string | null };
  url: string;
  userId: string;
}): Promise<ArtifactAccessDecision> {
  const decision = args.authorizer.checkArtifact(args.url, args.target, args.action ?? "view");
  if (decision.allowed) {
    return decision;
  }
  await auditPermissionDenied({
    action: args.action ?? "view",
    headers: args.headers,
    objectId: args.url,
    objectType: "artifact",
    path: args.auditPath,
    projectId: decision.projectId,
    reason: decision.reason,
    role: decision.role,
    userId: args.userId,
  });
  throw new StorageAccessDeniedError("当前角色无权访问该存储产物", decision);
}

/** 导出 / 分享项目级对象前校验项目查看权限；不存在时抛带 not_found 的错误交由调用方映射。 */
export async function enforceProjectAccess(args: {
  action?: RbacAction;
  auditPath: string;
  authorizer: StorageAuthorizer;
  headers: Headers;
  projectId: string;
  userId: string;
}): Promise<ProjectAccessDecision> {
  const decision = args.authorizer.checkProject(args.projectId, args.action ?? "view");
  if (!decision.exists) {
    throw new StorageAccessDeniedError("项目不存在", decision);
  }
  if (decision.allowed) {
    return decision;
  }
  await auditPermissionDenied({
    action: args.action ?? "view",
    headers: args.headers,
    objectId: args.projectId,
    objectType: "project",
    path: args.auditPath,
    projectId: args.projectId,
    reason: decision.reason,
    role: decision.role,
    userId: args.userId,
  });
  throw new StorageAccessDeniedError("当前角色无权访问该项目", decision);
}

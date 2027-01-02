import "server-only";

import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq } from "drizzle-orm";
import {
  classifyProcedure,
  hasPermission,
  isRbacRole,
  isRbacScopeType,
  type RbacAction,
  type RbacResource,
  type RbacRole,
  type RbacScopeType,
} from "~/lib/auth/rbac";
import { isPlainRecord } from "~/lib/is-record";
import { db } from "~/server/db";
import { teamMember, teamRoleAssignment } from "~/server/db/schema";
import { audit } from "~/server/lib/audit";
import { resolveScopes, type RbacScope } from "~/server/lib/rbac-scopes";

/** 一条角色授权记录（用户 × 角色 × 对象范围）。 */
export type AssignmentRow = {
  role: RbacRole;
  scopeId: string;
  scopeType: RbacScopeType;
  userId: string;
};

export type RbacDecision = {
  action: RbacAction;
  allowed: boolean;
  ownerUserId: string | null;
  resource: RbacResource;
  role: RbacRole | null;
  scopes: Array<RbacScope>;
};

async function loadAssignments(userId: string): Promise<Array<AssignmentRow> | null> {
  const member = await db
    .select({ userId: teamMember.userId })
    .from(teamMember)
    .where(eq(teamMember.userId, userId))
    .limit(1);
  if (member.length === 0) {
    return null;
  }
  const rows = await db
    .select({
      id: teamRoleAssignment.id,
      role: teamRoleAssignment.role,
      scopeId: teamRoleAssignment.scopeId,
      scopeType: teamRoleAssignment.scopeType,
      updatedAt: teamRoleAssignment.updatedAt,
      userId: teamRoleAssignment.userId,
    })
    .from(teamRoleAssignment)
    .where(eq(teamRoleAssignment.userId, userId))
    .orderBy(desc(teamRoleAssignment.updatedAt), asc(teamRoleAssignment.id));
  const seen = new Set<string>();
  const assignments: Array<AssignmentRow> = [];
  for (const row of rows) {
    if (!isRbacRole(row.role) || !isRbacScopeType(row.scopeType)) {
      continue;
    }
    const key = `${row.scopeType}:${row.scopeId}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    assignments.push({
      role: row.role,
      scopeId: row.scopeId,
      scopeType: row.scopeType,
      userId: row.userId,
    });
  }
  return assignments;
}

/**
 * 角色解析顺序：对象归属人（导演）→ 最具体对象的授权 → 上层对象授权 →
 * 全局授权；集合类调用（入参没有对象 id）允许用任一已授权角色兜底，
 * 具体对象调用绝不拿别的项目授权顶替。
 */
export function decideRole(args: {
  action: RbacAction;
  assignments: Array<AssignmentRow>;
  ownerUserId: string | null;
  resource: RbacResource;
  scopes: Array<RbacScope>;
  userId: string;
}): { allowed: boolean; role: RbacRole | null } {
  const { action, assignments, ownerUserId, resource, scopes, userId } = args;
  if (ownerUserId === userId) {
    return { allowed: true, role: "director" };
  }
  for (const scope of scopes) {
    const match = assignments.find(
      (assignment) => assignment.scopeType === scope.type && assignment.scopeId === scope.id,
    );
    if (match) {
      return { allowed: hasPermission(match.role, resource, action), role: match.role };
    }
  }
  const hasSpecificTarget = scopes.some((scope) => scope.type !== "global");
  if (!hasSpecificTarget && assignments.length > 0) {
    const allowedAssignment = assignments.find((assignment) =>
      hasPermission(assignment.role, resource, action),
    );
    if (allowedAssignment) {
      return { allowed: true, role: allowedAssignment.role };
    }
    return { allowed: false, role: assignments[0]?.role ?? null };
  }
  return { allowed: false, role: assignments[0]?.role ?? null };
}

export async function evaluateRbac(args: {
  input: Record<string, unknown>;
  path: string;
  type: string;
  userId: string;
}): Promise<RbacDecision | null> {
  const assignments = await loadAssignments(args.userId);
  if (assignments === null) {
    return null;
  }
  const { action, resource } = classifyProcedure(args.path, args.type, args.input);
  const { ownerUserId, scopes } = await resolveScopes(args.path, resource, args.input);
  const decision = decideRole({
    action,
    assignments,
    ownerUserId,
    resource,
    scopes,
    userId: args.userId,
  });
  return {
    action,
    allowed: decision.allowed,
    ownerUserId,
    resource,
    role: decision.role,
    scopes,
  };
}

export async function enforceRbac(args: {
  getRawInput: () => Promise<unknown>;
  headers: Headers;
  path: string;
  type: string;
  userId: string;
}): Promise<void> {
  const raw = await args.getRawInput();
  const input = isPlainRecord(raw) ? raw : {};
  const decision = await evaluateRbac({
    input,
    path: args.path,
    type: args.type,
    userId: args.userId,
  });
  if (decision === null || decision.allowed) {
    return;
  }
  const projectId = decision.scopes.find((scope) => scope.type === "project")?.id ?? null;
  const inputObjectId = input["objectId"];
  const inputProjectId = input["projectId"];
  const objectId =
    typeof inputObjectId === "string"
      ? inputObjectId
      : typeof inputProjectId === "string"
        ? inputProjectId
        : (decision.scopes[0]?.id ?? null);
  await audit(
    "permission_denied",
    { headers: args.headers, session: { user: { id: args.userId } } },
    {
      action: decision.action,
      path: args.path,
      resource: decision.resource,
      role: decision.role ?? "none",
      userId: args.userId,
    },
    {
      action: decision.action,
      actorId: args.userId,
      actorType: "human",
      ...(objectId === null ? {} : { objectId }),
      objectType: decision.resource,
      outcome: "denied",
      projectId,
    },
  );
  throw new TRPCError({
    code: "FORBIDDEN",
    message: `当前角色无权执行 ${decision.action}:${decision.resource}`,
  });
}

/** 供测试与路由复用的授权查询（无成员记录 ⇒ 本机路径，返回 null）。 */
export async function listUserAssignments(userId: string): Promise<Array<AssignmentRow> | null> {
  return loadAssignments(userId);
}

/** 供 rbac 路由使用：确认用户是团队成员，必要时补建成员行。 */
export async function ensureTeamMember(userId: string, addedBy: string | null): Promise<void> {
  await db
    .insert(teamMember)
    .values({ addedBy, userId })
    .onConflictDoNothing({ target: teamMember.userId });
}

/** 供 rbac 路由复用：按用户 + 对象查一条授权。 */
export async function findAssignment(userId: string, scopeType: string, scopeId: string) {
  const rows = await db
    .select()
    .from(teamRoleAssignment)
    .where(
      and(
        eq(teamRoleAssignment.userId, userId),
        eq(teamRoleAssignment.scopeType, scopeType),
        eq(teamRoleAssignment.scopeId, scopeId),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

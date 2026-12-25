import { eq } from "drizzle-orm";
import { z } from "zod";
import { RBAC_ROLES, RBAC_SCOPE_TYPES } from "~/lib/auth/rbac";
import { createTRPCRouter, authedProcedure } from "~/server/api/trpc";
import { db } from "~/server/db";
import { teamRoleAssignment } from "~/server/db/schema";
import { audit } from "~/server/lib/audit";
import { ensureTeamMember, findAssignment } from "~/server/lib/rbac-enforce";

function normalizeScope(scopeType: string, scopeId: string): string {
  return scopeType === "global" || scopeType === "settings" ? "" : scopeId;
}

const assignInput = z.object({
  role: z.enum(RBAC_ROLES),
  scopeId: z.string().default(""),
  scopeType: z.enum(RBAC_SCOPE_TYPES),
  userId: z.string().min(1),
});

const revokeInput = z.object({
  scopeId: z.string().default(""),
  scopeType: z.enum(RBAC_SCOPE_TYPES),
  userId: z.string().min(1),
});

/** FR-TM-03：角色分配 / 撤销 / 查询（写操作在 `authedProcedure` 的 RBAC 中间件按矩阵判，且写 `role_changed` 审计）。 */
export const rbacRouter = createTRPCRouter({
  listAssignments: authedProcedure
    .input(z.object({ userId: z.string().min(1).optional() }).optional())
    .query(async ({ input }) => {
      const userId = input?.userId;
      const rows = userId
        ? await db.select().from(teamRoleAssignment).where(eq(teamRoleAssignment.userId, userId))
        : await db.select().from(teamRoleAssignment);
      return { assignments: rows };
    }),

  assignRole: authedProcedure.input(assignInput).mutation(async ({ ctx, input }) => {
    const scopeId = normalizeScope(input.scopeType, input.scopeId);
    await ensureTeamMember(input.userId, ctx.user.id);
    const existing = await findAssignment(input.userId, input.scopeType, scopeId);
    if (existing) {
      await db
        .update(teamRoleAssignment)
        .set({ assignedBy: ctx.user.id, role: input.role, updatedAt: new Date() })
        .where(eq(teamRoleAssignment.id, existing.id));
    } else {
      await db.insert(teamRoleAssignment).values({
        assignedBy: ctx.user.id,
        role: input.role,
        scopeId,
        scopeType: input.scopeType,
        userId: input.userId,
      });
    }
    await audit(
      "role_changed",
      { headers: ctx.headers, session: { user: { id: ctx.user.id } } },
      {
        action: existing ? "role_updated" : "role_assigned",
        actorId: ctx.user.id,
        role: input.role,
        scopeId,
        scopeType: input.scopeType,
        targetUserId: input.userId,
      },
    );
    return findAssignment(input.userId, input.scopeType, scopeId);
  }),

  revokeRole: authedProcedure.input(revokeInput).mutation(async ({ ctx, input }) => {
    const scopeId = normalizeScope(input.scopeType, input.scopeId);
    const existing = await findAssignment(input.userId, input.scopeType, scopeId);
    if (existing) {
      await db.delete(teamRoleAssignment).where(eq(teamRoleAssignment.id, existing.id));
    }
    await audit(
      "role_changed",
      { headers: ctx.headers, session: { user: { id: ctx.user.id } } },
      {
        action: "role_revoked",
        actorId: ctx.user.id,
        role: existing?.role ?? "none",
        scopeId,
        scopeType: input.scopeType,
        targetUserId: input.userId,
      },
    );
    return { removed: existing !== null };
  }),
});

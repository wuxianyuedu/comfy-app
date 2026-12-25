import { vanillaApi } from "~/trpc/vanilla";
import type { RbacRole, RbacScopeType } from "./rbac";

export type RbacAssignmentInput = {
  role: RbacRole;
  scopeId?: string;
  scopeType: RbacScopeType;
  userId: string;
};

/** 读取角色分配；`userId` 省略时返回全员分配（受 RBAC 中间件保护）。 */
export async function listRbacAssignments(userId?: string) {
  return vanillaApi.rbac.listAssignments.query(userId ? { userId } : undefined);
}

/** 授予 / 变更角色；服务端写 `role_changed` 审计。 */
export async function assignRbacRole(input: RbacAssignmentInput) {
  return vanillaApi.rbac.assignRole.mutate({
    role: input.role,
    scopeId: input.scopeId ?? "",
    scopeType: input.scopeType,
    userId: input.userId,
  });
}

/** 撤销角色；成员记录保留，后续越权调用被拒并写 `permission_denied` 审计。 */
export async function revokeRbacRole(input: Omit<RbacAssignmentInput, "role">) {
  return vanillaApi.rbac.revokeRole.mutate({
    scopeId: input.scopeId ?? "",
    scopeType: input.scopeType,
    userId: input.userId,
  });
}

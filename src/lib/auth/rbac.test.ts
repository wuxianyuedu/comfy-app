import { describe, expect, it, vi } from "vitest";
import {
  RBAC_MATRIX,
  RBAC_RESOURCES,
  RBAC_ROLES,
  canManageRoles,
  classifyProcedure,
  hasPermission,
  isRbacRole,
  isRbacScopeType,
} from "./rbac";

const mocks = vi.hoisted(() => ({
  assignMutate: vi.fn(),
  listQuery: vi.fn(),
  revokeMutate: vi.fn(),
}));

vi.mock("~/trpc/vanilla", () => ({
  vanillaApi: {
    rbac: {
      assignRole: { mutate: mocks.assignMutate },
      listAssignments: { query: mocks.listQuery },
      revokeRole: { mutate: mocks.revokeMutate },
    },
  },
}));

import { assignRbacRole, listRbacAssignments, revokeRbacRole } from "./rbac-client";

describe("FR-TM-03 RBAC 角色矩阵", () => {
  it("六角色与五对象均有完整矩阵项", () => {
    expect(RBAC_ROLES).toHaveLength(6);
    expect(RBAC_RESOURCES).toHaveLength(5);
    for (const role of RBAC_ROLES) {
      for (const resource of RBAC_RESOURCES) {
        expect(Object.keys(RBAC_MATRIX[role][resource])).toEqual(
          expect.arrayContaining(["view", "edit", "approve", "delete"]),
        );
      }
    }
  });

  it("观察者所有对象只看，任何写 / 批 / 删都拒", () => {
    for (const resource of RBAC_RESOURCES) {
      expect(hasPermission("observer", resource, "view")).toBe(true);
      expect(hasPermission("observer", resource, "edit")).toBe(false);
      expect(hasPermission("observer", resource, "approve")).toBe(false);
      expect(hasPermission("observer", resource, "delete")).toBe(false);
    }
  });

  it("美术能改镜头不能改剧本；编剧能改剧本不能改镜头", () => {
    expect(hasPermission("artist", "shot", "edit")).toBe(true);
    expect(hasPermission("artist", "episode", "edit")).toBe(false);
    expect(hasPermission("screenwriter", "episode", "edit")).toBe(true);
    expect(hasPermission("screenwriter", "shot", "edit")).toBe(false);
  });

  it("后期与美术同为镜头 / 资产可改，制片可批不可删设置，导演全权", () => {
    expect(hasPermission("post", "shot", "edit")).toBe(true);
    expect(hasPermission("post", "asset", "edit")).toBe(true);
    expect(hasPermission("producer", "episode", "approve")).toBe(true);
    expect(hasPermission("producer", "settings", "delete")).toBe(false);
    expect(hasPermission("director", "settings", "delete")).toBe(true);
    expect(canManageRoles("director")).toBe(true);
    expect(canManageRoles("artist")).toBe(false);
  });

  it("角色与 scope 类型守卫拒绝未知值", () => {
    expect(isRbacRole("director")).toBe(true);
    expect(isRbacRole("admin")).toBe(false);
    expect(isRbacScopeType("episode")).toBe(true);
    expect(isRbacScopeType("workspace")).toBe(false);
  });
});

describe("FR-TM-03 procedure 归类", () => {
  it("query 统一归看；mutation 按名称归改 / 批 / 删", () => {
    expect(classifyProcedure("project.list", "query")).toEqual({
      action: "view",
      resource: "project",
    });
    expect(classifyProcedure("setting.save", "mutation")).toEqual({
      action: "edit",
      resource: "settings",
    });
    expect(classifyProcedure("project.deleteProject", "mutation")).toEqual({
      action: "delete",
      resource: "project",
    });
    expect(classifyProcedure("run.reviewShot", "mutation")).toEqual({
      action: "approve",
      resource: "shot",
    });
    expect(classifyProcedure("asset.deleteAsset", "mutation")).toEqual({
      action: "delete",
      resource: "asset",
    });
  });

  it("剧本类 procedure 归「集」对象，角色管理写操作归「设置批」", () => {
    expect(classifyProcedure("workshop.reviseScript", "mutation")).toEqual({
      action: "edit",
      resource: "episode",
    });
    expect(classifyProcedure("workshop.reviewScript", "mutation")).toEqual({
      action: "approve",
      resource: "episode",
    });
    expect(classifyProcedure("series.updateEpisode", "mutation")).toEqual({
      action: "edit",
      resource: "episode",
    });
    expect(classifyProcedure("rbac.assignRole", "mutation")).toEqual({
      action: "approve",
      resource: "settings",
    });
  });

  it("路由级 caller 的无命名空间 path 仍能按 procedure 名归对象", () => {
    expect(classifyProcedure("start", "mutation")).toEqual({
      action: "edit",
      resource: "shot",
    });
    expect(classifyProcedure("updateEpisode", "mutation")).toEqual({
      action: "edit",
      resource: "episode",
    });
    expect(classifyProcedure("reviseScript", "mutation")).toEqual({
      action: "edit",
      resource: "episode",
    });
    expect(classifyProcedure("create", "mutation", { script: "s", type: "short_video" })).toEqual({
      action: "edit",
      resource: "shot",
    });
    expect(classifyProcedure("create", "mutation", { title: "系列" })).toEqual({
      action: "edit",
      resource: "episode",
    });
    expect(classifyProcedure("create", "mutation")).toEqual({
      action: "edit",
      resource: "project",
    });
  });
});

describe("FR-TM-03 RBAC 客户端包装", () => {
  it("列表 / 授予 / 撤销都走 rbac 路由并转发参数", async () => {
    mocks.listQuery.mockResolvedValue({ assignments: [] });
    mocks.assignMutate.mockResolvedValue({ role: "artist" });
    mocks.revokeMutate.mockResolvedValue({ removed: true });

    await expect(listRbacAssignments()).resolves.toEqual({ assignments: [] });
    expect(mocks.listQuery).toHaveBeenCalledWith(undefined);

    await listRbacAssignments("user-b");
    expect(mocks.listQuery).toHaveBeenLastCalledWith({ userId: "user-b" });

    await expect(
      assignRbacRole({ role: "artist", scopeId: "proj-1", scopeType: "project", userId: "user-b" }),
    ).resolves.toEqual({ role: "artist" });
    expect(mocks.assignMutate).toHaveBeenCalledWith({
      role: "artist",
      scopeId: "proj-1",
      scopeType: "project",
      userId: "user-b",
    });

    await expect(revokeRbacRole({ scopeType: "global", userId: "user-b" })).resolves.toEqual({
      removed: true,
    });
    expect(mocks.revokeMutate).toHaveBeenCalledWith({
      scopeId: "",
      scopeType: "global",
      userId: "user-b",
    });
  });
});

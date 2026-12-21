// workflow-local-roots 的单一出处测试。
//
// 钉住：`getLocalWorkflowRoots`（list 磁盘扫描）与 `getAllowedLocalWorkflowRoots`（create 导入边界）
// 同走一份出处 —— 唯一根 = 设置里 ComfyUI 安装路径推导出的 workflows 目录；改其一这里就红。
// （历史上还有个 `.env` 的 LOCAL_WORKFLOWS_PATH 可加扫额外目录，但界面上不可配、又出现在用户可见
// 文案里，属幽灵配置，已移除；这里同时钉住「不再从 .env 兜底」。）

import { beforeEach, describe, expect, it, vi } from "vitest";

const settingsStub = vi.hoisted(() => ({ comfyuiPath: "" }));
vi.mock("~/lib/app-settings/app-settings.server", () => ({
  getSettingsSync: vi.fn(() => ({ comfyuiPath: settingsStub.comfyuiPath })),
  deriveComfyuiWorkflowsDir: vi.fn((root: string) => (root ? `${root}/workflows` : null)),
}));

import {
  getAllowedLocalWorkflowRoots,
  getLocalWorkflowRoots,
  isWithinAllowedLocalWorkflowRoot,
} from "./workflow-local-roots";

beforeEach(() => {
  settingsStub.comfyuiPath = "";
});

describe("本地工作流根目录：扫描与导入守卫同源，唯一来源是 ComfyUI workflows 目录", () => {
  it("设了 ComfyUI 路径 → 根 = 其推导的 workflows 目录，扫描与守卫逐项一致", () => {
    settingsStub.comfyuiPath = "D:/ComfyUI";
    expect(getLocalWorkflowRoots()).toEqual(["D:/ComfyUI/workflows"]);
    expect(getAllowedLocalWorkflowRoots()).toEqual(getLocalWorkflowRoots());
  });

  it("没设 ComfyUI 路径 → 没有任何根（不再从 .env 兜底）", () => {
    settingsStub.comfyuiPath = "";
    expect(getLocalWorkflowRoots()).toEqual([]);
    expect(getAllowedLocalWorkflowRoots()).toEqual([]);
  });

  it("isWithinAllowedLocalWorkflowRoot：目录内放行、目录外拒绝", () => {
    settingsStub.comfyuiPath = "D:/ComfyUI";
    expect(isWithinAllowedLocalWorkflowRoot("D:/ComfyUI/workflows/sub/a.json")).toBe(true);
    expect(isWithinAllowedLocalWorkflowRoot("D:/elsewhere/a.json")).toBe(false);
  });
});

// 首次使用引导（#5862）：步骤推进、去配置关闭引导、跳过/完成落本地标记。
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const onboarding = vi.hoisted(() => ({
  refresh: vi.fn(() => Promise.resolve()),
  status: {
    comfyConfigured: false,
    comfyRunning: false,
    modelCount: 0,
    workflowCount: 0,
  },
}));
vi.mock("./hooks/use-onboarding", () => ({
  ONBOARDING_STORAGE_KEY: "comfyapp:onboarding:v1",
  useOnboarding: () => ({ loading: false, refresh: onboarding.refresh, status: onboarding.status }),
}));

import { OnboardingWizard } from "./OnboardingWizard";

beforeEach(() => {
  window.localStorage.clear();
});
afterEach(cleanup);

function view(overrides: { onClose?: () => void; onNewProject?: () => void; open?: boolean } = {}) {
  const onClose = overrides.onClose ?? vi.fn();
  const onNewProject = overrides.onNewProject ?? vi.fn();
  render(
    <OnboardingWizard
      onClose={onClose}
      onNewProject={onNewProject}
      open={overrides.open ?? true}
    />,
  );
  return { onClose, onNewProject };
}

describe("OnboardingWizard", () => {
  it("按步骤推进：欢迎 → 创作后端 → 模型 → 工作流 → 完成", () => {
    view();
    expect(screen.getByText("开始使用 Comfy App")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    expect(screen.getByText(/还没有配置 ComfyUI/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    expect(screen.getByText(/还没有模型配置/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    expect(screen.getByText(/工作流库还是空的/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    expect(screen.getByText(/还有未完成的项/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "新建项目" })).toBeTruthy();
  });

  it("去配置入口关闭引导，不写完成标记（回来还能继续）", () => {
    const { onClose } = view();
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    fireEvent.click(screen.getByRole("button", { name: "去配置创作后端" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("comfyapp:onboarding:v1")).toBeNull();
  });

  it("跳过或完成会写本地标记，完成步可直接新建项目", () => {
    const onNewProject = vi.fn();
    const { onClose } = view({ onNewProject });
    fireEvent.click(screen.getByRole("button", { name: "跳过引导" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("comfyapp:onboarding:v1")).toBe("done");

    window.localStorage.clear();
    const second = view({ onNewProject });
    for (let i = 0; i < 4; i += 1) {
      fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    }
    fireEvent.click(screen.getByRole("button", { name: "新建项目" }));
    expect(second.onNewProject).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("comfyapp:onboarding:v1")).toBe("done");
  });

  it("open=false 不渲染", () => {
    view({ open: false });
    expect(screen.queryByText("开始使用 Comfy App")).toBeNull();
  });
});

// 新手引导（#5862 / #5881）：步骤推进、去配置关闭引导、打开即从第一步开始且不写本地标记。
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

  it("去配置入口关闭引导，不写本地标记", () => {
    const { onClose } = view();
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    fireEvent.click(screen.getByRole("button", { name: "去配置创作后端" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("comfyapp:onboarding:v1")).toBeNull();
  });

  it("跳过或完成只关闭、不写本地标记（#5881：没有自动弹的那一侧之后，标记没有读者）", () => {
    const onNewProject = vi.fn();
    const { onClose } = view({ onNewProject });
    fireEvent.click(screen.getByRole("button", { name: "跳过引导" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("comfyapp:onboarding:v1")).toBeNull();
  });

  it("走到完成步可直接新建项目", () => {
    const onNewProject = vi.fn();
    const { onClose } = view({ onNewProject });
    for (let i = 0; i < 4; i += 1) {
      fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    }
    fireEvent.click(screen.getByRole("button", { name: "新建项目" }));
    expect(onNewProject).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("每次打开都从第一步开始（手动重开不会停在上次那一步）", () => {
    const { rerender } = render(<OnboardingWizard onClose={vi.fn()} onNewProject={vi.fn()} open />);
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    expect(screen.getByText(/还没有配置 ComfyUI/)).toBeTruthy();

    rerender(<OnboardingWizard onClose={vi.fn()} onNewProject={vi.fn()} open={false} />);
    rerender(<OnboardingWizard onClose={vi.fn()} onNewProject={vi.fn()} open />);
    expect(screen.getByText(/本应用在本机生成图片/)).toBeTruthy();
  });

  it("open=false 不渲染", () => {
    view({ open: false });
    expect(screen.queryByText("开始使用 Comfy App")).toBeNull();
  });
});

// 项目设置「默认工作流」展示件：四类入口齐全，失效的旧默认值显式标注而不是静默吞掉。
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import { ProjectWorkflowDefaultsSection } from "./ProjectWorkflowDefaultsSection";

function renderSection(currentImage = "") {
  render(
    <ProjectWorkflowDefaultsSection
      state={{
        defaults: {
          imageWorkflowId: currentImage,
          lipSyncWorkflowId: "",
          ttsWorkflowId: "",
          videoWorkflowId: "",
        },
        error: null,
        isLoading: false,
        optionsByField: {
          imageWorkflowId: [{ id: "wf-img", label: "动漫图像（T2I）" }],
          lipSyncWorkflowId: [],
          ttsWorkflowId: [],
          videoWorkflowId: [{ id: "wf-vid", label: "动漫视频（I2V）" }],
        },
        saveDefault: vi.fn(() => Promise.resolve()),
        savingField: "",
      }}
    />,
  );
}

describe("ProjectWorkflowDefaultsSection", () => {
  it("渲染图像 / 视频 / 对口型 / TTS 四类默认工作流选择", () => {
    renderSection();
    expect(screen.getByText("图像工作流")).toBeTruthy();
    expect(screen.getByText("视频工作流")).toBeTruthy();
    expect(screen.getByText("对口型工作流")).toBeTruthy();
    expect(screen.getByText("TTS 工作流")).toBeTruthy();
    expect(screen.getByText(/未显式传工作流 id/)).toBeTruthy();
  });

  it("当前默认值已失效时保留并标注，不静默丢弃", () => {
    renderSection("wf-gone");
    expect(screen.getByText(/wf-gone（当前已失效，请重新选择）/)).toBeTruthy();
  });
});

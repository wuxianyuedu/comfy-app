//
// 工坊持久化回归测试（Phase 2 重写）。守住的根因：loadWorkshopDraftOnce() 只在
// 缓存 === undefined 时重读，而卸载时 invalidateDraftCache() 置 null —— null !==
// undefined，重挂载会跳过重读返回 null（切页签后剧本被清空）。当前项目 = 画布
// 活跃 proj_*（canvas-store.getActiveId），测试先建真实项目再验按该键持久化。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";
import { useWorkshopPipeline } from "~/components/workshop/hooks/use-workshop-pipeline";
import { createProject, getActiveId } from "~/lib/project-canvas/canvas-store";
import { isPlainRecord } from "~/lib/is-record";

vi.mock("~/lib/workshop/character-portrait-client", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory41(),
);
vi.mock("~/components/workshop/hooks/use-episode-target-duration", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory73(),
);

const SCRIPT = "# 我的剧本\n场景一 小满出门";

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
    const url = requestUrl(input);
    if (url.includes("/api/workshop/draft")) {
      return Promise.resolve(
        new Response(JSON.stringify({ drafts: [], exists: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify({ skills: [], models: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
});

afterEach(() => {
  cleanup();
});

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
}

describe("useWorkshopPipeline 剧本持久化回归（Phase 2：按 proj_* 键）", () => {
  it("工坊跟随画布活跃项目：activeProjectId = 当前 proj_*", () => {
    const project = createProject("我的短剧");
    const { result } = renderHook(() => useWorkshopPipeline());
    expect(result.current.activeProjectId).toBe(project.id);
    expect(getActiveId()).toBe(project.id);
  });

  it("多项目页签同场：显式 projectId 各读自己的草稿，不串全局活跃项目", () => {
    const projectA = createProject("项目A");
    const projectB = createProject("项目B");
    expect(getActiveId()).toBe(projectB.id);

    const a = renderHook(() => useWorkshopPipeline({ projectId: projectA.id }));
    expect(a.result.current.activeProjectId).toBe(projectA.id);
    expect(a.result.current.scriptMarkdown).toBe("");
    act(() => {
      a.result.current.setScriptMarkdown(SCRIPT);
    });

    const b = renderHook(() => useWorkshopPipeline({ projectId: projectB.id }));
    expect(b.result.current.activeProjectId).toBe(projectB.id);
    expect(b.result.current.scriptMarkdown).toBe("");

    a.unmount();
    const aAgain = renderHook(() => useWorkshopPipeline({ projectId: projectA.id }));
    expect(aAgain.result.current.scriptMarkdown).toBe(SCRIPT);
    aAgain.unmount();
    b.unmount();
  });

  it("导入剧本后切页签(卸载)再切回，内容不丢失", () => {
    const project = createProject();
    const projectId = project.id;

    const first = renderHook(() => useWorkshopPipeline());
    expect(first.result.current.scriptMarkdown).toBe("");
    expect(first.result.current.activeProjectId).toBe(projectId);

    // 用户文件导入剧本 → 等价 setScriptMarkdown(text)
    act(() => {
      first.result.current.setScriptMarkdown(SCRIPT);
    });
    expect(first.result.current.scriptMarkdown).toBe(SCRIPT);

    // 切走页签 → 卸载兜底应已把剧本落盘到按 proj_* 命名的键
    first.unmount();
    const key = `comfyapp.workshop.draft.${projectId}.v1`;
    const stored: string | null = localStorage.getItem(key);
    expect(stored).toBeTruthy();
    if (stored === null) {
      throw new Error("卸载未把剧本落盘");
    }
    const parsed: unknown = JSON.parse(stored);
    if (!isPlainRecord(parsed) || typeof parsed["scriptMarkdown"] !== "string") {
      throw new Error("落盘的草稿不是预期的 JSON 对象");
    }
    expect(parsed["scriptMarkdown"]).toBe(SCRIPT);

    // 切回 → 重挂载，剧本应恢复而非清空
    const second = renderHook(() => useWorkshopPipeline());
    expect(second.result.current.activeProjectId).toBe(projectId);
    expect(second.result.current.scriptMarkdown).toBe(SCRIPT);
    second.unmount();
  });

  it("无活跃项目时工坊不崩：activeProjectId 为空串、状态落默认值", () => {
    // 不建项目直接渲染（异常路径；正常由 Phase 1 闸门保证有活跃项目）
    const { result } = renderHook(() => useWorkshopPipeline());
    expect(result.current.activeProjectId).toBe("");
    expect(result.current.scriptMarkdown).toBe("");
  });
});

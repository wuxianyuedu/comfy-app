// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ModelTestRunInput } from "./model-test-runs";
import { MODEL_TEST_OMITTED_MEDIA_TEXT, runsForScope, useModelTestRuns } from "./model-test-runs";

const RUNS_STORAGE_KEY = "workshop:model-test-runs:v1";

function run(sessionKey: string, index: number): ModelTestRunInput {
  return {
    durationMs: index,
    error: null,
    kind: "image",
    mode: "T2I",
    model: sessionKey,
    referenceImages: [],
    result: { kind: "image", url: `https://img.example/${String(index)}.png` },
    sessionKey,
    startedAt: index,
    status: "succeeded",
    values: {},
  };
}

describe("useModelTestRuns", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("每个模型会话各保留最近 30 条，不被其他模型的历史逐出", () => {
    const { result } = renderHook(() => useModelTestRuns());
    act(() => {
      for (let index = 0; index < 35; index += 1) {
        result.current.recordRun(run("image::T2I::a", index));
      }
      for (let index = 35; index < 40; index += 1) {
        result.current.recordRun(run("image::T2I::b", index));
      }
    });

    const a = result.current.runs.filter((item) => item.sessionKey === "image::T2I::a");
    const b = result.current.runs.filter((item) => item.sessionKey === "image::T2I::b");
    expect(a).toHaveLength(30);
    expect(a[0]?.startedAt).toBe(34);
    expect(a.at(-1)?.startedAt).toBe(5);
    expect(b).toHaveLength(5);
    expect(result.current.runs).toHaveLength(35);
  });
});

/* ISSUE #6527：运行记录关掉窗口重开就没了 —— 现在 localStorage 写穿 + 挂载 hydrate。 */
describe("useModelTestRuns 持久化（#6527）", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("recordRun 写穿存储；重开（新挂载）后 hydrate 回原来的记录", () => {
    const first = renderHook(() => useModelTestRuns());
    act(() => {
      first.result.current.recordRun(run("image::T2I::a", 1000));
      first.result.current.recordRun(run("image::T2I::a", 1001));
    });
    first.unmount();

    // 模拟「关掉窗口再打开」：新挂载从存储 hydrate。
    const reopened = renderHook(() => useModelTestRuns());
    expect(reopened.result.current.runs.map((r) => r.startedAt)).toEqual([1001, 1000]);
  });

  it("运行现场随记录持久化并在重开时恢复", () => {
    const historyRun: ModelTestRunInput = {
      ...run("image::T2I::a", 1002),
      previewRows: [
        {
          body: { prompt: "历史请求" },
          durationMs: null,
          endpoint: "https://a/v1/images/generations",
          excerpt: null,
          ok: true,
          phase: "image",
          status: null,
        },
      ],
      responseRows: [
        {
          body: { prompt: "历史请求" },
          durationMs: 120,
          endpoint: "https://a/v1/images/generations",
          excerpt: "https://img.example/1002.png",
          ok: true,
          phase: "image",
          status: 200,
        },
      ],
      submissionRow: {
        body: { workflowInputs: [{ name: "width", nodeId: "5", value: 832 }] },
        durationMs: null,
        endpoint: "generate.generate（本地 ComfyUI）",
        excerpt: null,
        ok: true,
        phase: "relay",
        status: null,
      },
      taskId: "task-1002",
      taskLogs: [{ t: 10, level: "info", msg: "历史执行日志" }],
    };
    const first = renderHook(() => useModelTestRuns());
    act(() => {
      first.result.current.recordRun(historyRun);
    });
    first.unmount();

    const reopened = renderHook(() => useModelTestRuns());
    const restored = reopened.result.current.runs[0];
    expect(restored?.previewRows).toEqual(historyRun.previewRows);
    expect(restored?.responseRows).toEqual(historyRun.responseRows);
    expect(restored?.submissionRow).toEqual(historyRun.submissionRow);
    expect(restored?.taskId).toBe("task-1002");
    expect(restored?.taskLogs).toEqual(historyRun.taskLogs);
  });

  it("clearRuns 落盘：重开后是空的（清空不只是清内存）", () => {
    const first = renderHook(() => useModelTestRuns());
    act(() => {
      first.result.current.recordRun(run("image::T2I::a", 1000));
    });
    act(() => {
      first.result.current.clearRuns();
    });
    first.unmount();

    const reopened = renderHook(() => useModelTestRuns());
    expect(reopened.result.current.runs).toEqual([]);
  });

  it("每会话 30 条上限同样持久化（重开不超上限）", () => {
    const first = renderHook(() => useModelTestRuns());
    act(() => {
      for (let index = 0; index < 40; index += 1) {
        first.result.current.recordRun(run("image::T2I::a", index));
      }
    });
    first.unmount();
    const reopened = renderHook(() => useModelTestRuns());
    expect(reopened.result.current.runs).toHaveLength(30);
  });

  it("坏存储内容不崩、不显示假记录（非数组 / 缺承重字段的条目丢弃）", () => {
    localStorage.setItem(RUNS_STORAGE_KEY, "not-json");
    const garbage = renderHook(() => useModelTestRuns());
    expect(garbage.result.current.runs).toEqual([]);

    localStorage.setItem(
      RUNS_STORAGE_KEY,
      JSON.stringify([{ sessionKey: "x" }, { ...run("image::T2I::a", 5), id: "5-1" }]),
    );
    const mixed = renderHook(() => useModelTestRuns());
    // 只有承重字段齐的那条留下，缺 id/startedAt 的坏条目丢弃。
    expect(mixed.result.current.runs.map((r) => r.startedAt)).toEqual([5]);
  });

  it("重开后新记录不与恢复来的 id 撞车", () => {
    const first = renderHook(() => useModelTestRuns());
    act(() => {
      first.result.current.recordRun(run("image::T2I::a", 1000));
    });
    first.unmount();

    const reopened = renderHook(() => useModelTestRuns());
    act(() => {
      reopened.result.current.recordRun(run("image::T2I::a", 1000));
    });
    const ids = reopened.result.current.runs.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("整份 data URL 不写进 localStorage：恢复时剥离占位值并提示大图已省略", () => {
    const dataUrl = `data:image/png;base64,${"A".repeat(4096)}`;
    const mediaRun: ModelTestRunInput = {
      ...run("image::T2I::a", 2000),
      previewRows: [
        {
          body: { image: dataUrl, prompt: "保留提示词" },
          durationMs: null,
          endpoint: "https://a/v1/images/generations",
          excerpt: dataUrl,
          ok: true,
          phase: "image",
          status: null,
        },
      ],
      referenceImages: [dataUrl],
      result: { kind: "image", url: dataUrl },
      values: { image: dataUrl, prompt: "保留提示词" },
    };
    const first = renderHook(() => useModelTestRuns());
    act(() => {
      first.result.current.recordRun(mediaRun);
    });
    const raw = localStorage.getItem(RUNS_STORAGE_KEY) ?? "";
    expect(raw).not.toContain("data:image");
    expect(raw).toContain(MODEL_TEST_OMITTED_MEDIA_TEXT);
    expect(raw).toContain("保留提示词");
    expect(first.result.current.storageNotice).toContain("大图未持久化");
    first.unmount();

    const reopened = renderHook(() => useModelTestRuns());
    const restored = reopened.result.current.runs[0];
    expect(restored?.referenceImages).toEqual([]);
    expect(restored?.result).toBeNull();
    expect(restored?.values.image).toBeUndefined();
    expect(restored?.values.prompt).toBe("保留提示词");
    expect(restored?.omittedMedia).toBe(true);
    expect(reopened.result.current.storageNotice).toContain("大图未持久化");
  });

  it("长日志截断且超过体积预算时淘汰较早记录并给出提示", () => {
    const hugeLogs = Array.from({ length: 80 }, (_, index) => ({
      level: "info" as const,
      msg: `${String(index)}-${"x".repeat(20_000)}`,
      t: index,
    }));
    const first = renderHook(() => useModelTestRuns());
    act(() => {
      first.result.current.recordRun({
        ...run("image::T2I::a", 3000),
        taskLogs: hugeLogs,
      });
      first.result.current.recordRun({
        ...run("image::T2I::a", 3001),
        taskLogs: hugeLogs,
      });
    });
    const stored: unknown = JSON.parse(localStorage.getItem(RUNS_STORAGE_KEY) ?? "[]");
    expect(Array.isArray(stored) ? stored.length : -1).toBe(1);
    expect(first.result.current.storageNotice).toContain("已省略较早的 1 条");
  });

  it("本地存储写入失败时给出可见提示，不静默丢记录", () => {
    const setItemSpy = vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    try {
      const first = renderHook(() => useModelTestRuns());
      act(() => {
        first.result.current.recordRun(run("image::T2I::a", 4000));
      });
      expect(first.result.current.storageNotice).toContain("未能写入本地存储");
      expect(first.result.current.runs).toHaveLength(1);
    } finally {
      setItemSpy.mockRestore();
    }
  });

  it("按当前模型清空只删除该会话记录，其他模型保留并落盘", () => {
    const first = renderHook(() => useModelTestRuns());
    act(() => {
      first.result.current.recordRun(run("image::T2I::a", 5000));
      first.result.current.recordRun(run("image::T2I::b", 5001));
      first.result.current.recordRun(run("image::T2I::a", 5002));
    });
    act(() => {
      first.result.current.clearRuns("current", "image::T2I::a");
    });
    expect(first.result.current.runs.map((item) => item.sessionKey)).toEqual(["image::T2I::b"]);
    first.unmount();

    const reopened = renderHook(() => useModelTestRuns());
    expect(reopened.result.current.runs.map((item) => item.startedAt)).toEqual([5001]);
  });
});

describe("runsForScope（#5716）", () => {
  const runs = ["image::T2I::a", "image::T2I::b", "image::T2I::a"].map((sessionKey, index) => ({
    ...run(sessionKey, index),
    id: `run-${String(index)}`,
  }));

  it("当前模型只看本格；全部模型跨格保留原顺序", () => {
    expect(runsForScope(runs, "current", "image::T2I::a").map((item) => item.id)).toEqual([
      "run-0",
      "run-2",
    ]);
    expect(runsForScope(runs, "all", "image::T2I::a")).toHaveLength(3);
  });
});

/**
 * 成功收口归档件写入：manifest.json / workflow.json 的字段归一、原子写与失败降级。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isRecord } from "~/lib/is-record";

import { configureExecutorFinalize } from "./executor-finalize-deps";
import { writeSuccessManifest } from "./executor-finalize-manifest";

function readJson(file: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!isRecord(parsed)) {
    throw new Error(`期望 JSON 对象：${file}`);
  }
  return parsed;
}

const runtimeLog = {
  error: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
};

let tmp = "";

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "finalize-manifest-"));
  runtimeLog.error.mockClear();
  runtimeLog.info.mockClear();
  runtimeLog.warn.mockClear();
  configureExecutorFinalize({ runtimeLog });
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe("writeSuccessManifest", () => {
  it("有任务行与执行快照：写出 manifest.json 与 workflow.json", async () => {
    const dir = path.join(tmp, "task-1");
    const executedWorkflow = { nodes: [{ id: 1 }] };
    await writeSuccessManifest({
      actualSeed: 123,
      dir,
      executedWorkflow,
      projectId: "proj-1",
      reqSeed: undefined,
      runtime: { seed: 123, steps: 20 },
      saved: [{ localPath: "/api/generated/image/t1.png", mediaType: "image" }],
      sizeStr: "1024x1024",
      taskId: "task-1",
      taskParams: { workflow: null, workflowInputs: [{ node: "prompt" }] },
      taskRow: {
        createdAt: new Date("2026-01-01T00:00:00Z"),
        negativePrompt: "negative",
        params: {},
        projectId: "proj-1",
        prompt: "hello",
        referenceImages: ["/api/generated/ref.png"],
        userId: "user-1",
        workflowName: "workflow",
      },
    });

    const manifest = readJson(path.join(dir, "manifest.json"));
    expect(manifest).toMatchObject({
      taskId: "task-1",
      projectId: "proj-1",
      files: [{ localPath: "/api/generated/image/t1.png", mediaType: "image" }],
      workshop: { modelName: null, modeCode: null, modeName: null },
      params: {
        prompt: "hello",
        negativePrompt: "negative",
        seed: "123",
        size: "1024x1024",
        referenceImages: ["/api/generated/ref.png"],
        workflowInputs: [{ node: "prompt" }],
      },
      workflow: {
        id: null,
        name: "workflow",
        modes: [],
        defaultMode: null,
        runtime: { seed: 123, steps: 20 },
      },
    });
    const time = manifest["time"];
    const createdAt = isRecord(time) ? time["createdAt"] : null;
    expect(typeof createdAt).toBe("string");
    expect(createdAt).toMatch(/\+08:00$/);
    expect(readJson(path.join(dir, "workflow.json"))).toEqual(executedWorkflow);
  });

  it("空任务行且无执行快照：归一为空值，不写 workflow.json", async () => {
    const dir = path.join(tmp, "task-2");
    await writeSuccessManifest({
      actualSeed: undefined,
      dir,
      executedWorkflow: null,
      projectId: null,
      reqSeed: "req-seed",
      runtime: {},
      saved: [],
      sizeStr: "",
      taskId: "task-2",
      taskParams: { workflow: "wf-1" },
      taskRow: null,
    });

    const manifest = readJson(path.join(dir, "manifest.json"));
    expect(manifest).toMatchObject({
      taskId: "task-2",
      projectId: null,
      params: {
        prompt: null,
        negativePrompt: null,
        seed: "req-seed",
        size: null,
        referenceImages: [],
        workflowInputs: [],
      },
      workflow: { id: "wf-1", name: null, modes: [], defaultMode: null },
    });
    const time = manifest["time"];
    expect(isRecord(time) ? time["createdAt"] : undefined).toBeNull();
    expect(fs.existsSync(path.join(dir, "workflow.json"))).toBe(false);
  });

  it("落盘失败只 warn 不抛出", async () => {
    const blocker = path.join(tmp, "not-a-dir");
    fs.writeFileSync(blocker, "x");
    await expect(
      writeSuccessManifest({
        actualSeed: undefined,
        dir: blocker,
        executedWorkflow: null,
        projectId: null,
        reqSeed: undefined,
        runtime: {},
        saved: [],
        sizeStr: "",
        taskId: "task-3",
        taskParams: {},
        taskRow: null,
      }),
    ).resolves.toBeUndefined();
    expect(runtimeLog.warn).toHaveBeenCalledWith(expect.stringContaining("manifest.json 落盘失败"));
  });
});

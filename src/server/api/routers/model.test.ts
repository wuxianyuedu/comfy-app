/**
 * model.router 用例：模型库不再有「每用户启用目录」这一层（ISSUE #3368），
 * 目录清单全部来自 ComfyUI 的 `GET /api/models`，所有目录默认启用。判三件事：
 * `sync` 不带用户参数（扫描全部目录）；`configList` 的目录去重 / 排序 / 计数 / label；
 * `comfyReachable` 与 `comfyuiPathConfigured` 是空态降级判据，不能让页面 500。
 * mock：`~/lib/models`、`~/lib/comfyui/client`、`~/lib/app-settings/app-settings.server`、`fetch`。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { scan, comfy, settings, files, reveal } = vi.hoisted(() => ({
  scan: {
    syncModels: vi.fn(() => 7),
    modelCountsByFolder: vi.fn(() => ({ checkpoints: 3, vae: 2 })),
  },
  comfy: {
    listModelFolders: vi.fn(
      /* SAFETY: 类型断言已复核 */
      () => ["vae", "checkpoints", "vae"] as Array<string>,
    ),
    comfyBase: vi.fn(() => "http://127.0.0.1:8188"),
  },
  settings: {
    getSettingsSync: vi.fn(() => ({ comfyuiPath: String.raw`G:\ComfyUI` })),
  },
  files: {
    enrichModelFiles: vi.fn((rows: Array<Record<string, unknown>>) =>
      rows.map((row) => ({
        ...row,
        filePath: String.raw`G:\ComfyUI\models\x\a.safetensors`,
        fileSize: 1024,
        folderPath: String.raw`G:\ComfyUI\models\x`,
      })),
    ),
    findModelFile: vi.fn(() => ({
      filePath: null as string | null,
      fileSize: null as number | null,
      folderPath: null as string | null,
    })),
    resolveModelFileRoots: vi.fn(() => [String.raw`G:\ComfyUI\models`]),
    modelScopedProbe: vi.fn(() => () => true),
  },
  reveal: {
    revealPathInFileManager: vi.fn(() => ({ detail: "已在文件管理器里定位", ok: true })),
  },
}));

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory04(),
);
vi.mock("~/lib/models", () => ({
  syncModels: scan.syncModels,
  modelCountsByFolder: scan.modelCountsByFolder,
}));
vi.mock("~/lib/comfyui/client", () => ({
  listModelFolders: comfy.listModelFolders,
  comfyBase: comfy.comfyBase,
}));
vi.mock("~/lib/app-settings/app-settings.server", () => ({
  getSettingsSync: settings.getSettingsSync,
}));
vi.mock("~/lib/comfyui/model-files.server", () => ({
  enrichModelFiles: files.enrichModelFiles,
  findModelFile: files.findModelFile,
  resolveModelFileRoots: files.resolveModelFileRoots,
  modelScopedProbe: files.modelScopedProbe,
}));
vi.mock("~/lib/shell/reveal-path", () => ({
  revealPathInFileManager: reveal.revealPathInFileManager,
}));

import { createCallerFactory } from "~/server/api/trpc";
import { modelRepository, workflowTemplateRepository } from "~/lib/core/repository";
import type { Model } from "~/server/db/schema";
import { modelRouter } from "~/server/api/routers/model";
import { makeCtx } from "../../../../tests/helpers/trpc";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const createCaller = createCallerFactory(modelRouter);
const caller = () => createCaller(makeCtx());

/** 详情 / 删除用例的最小模型行（DB 余额字段按 schema 默认值补齐）。 */
function modelRow(overrides: Partial<Model> = {}): Model {
  return {
    id: "m1",
    name: "AntiPlastic",
    type: "loras",
    fileName: "AntiPlastic.safetensors",
    folder: "loras",
    subfolder: null,
    baseModel: "SDXL",
    coverUrl: null,
    description: null,
    category: null,
    isAvailable: true,
    source: "LOCAL",
    scannedAt: new Date("2026-12-05T00:00:00.000Z"),
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Response("", { status: 200 })),
  );
});

describe("model.configList —— 目录清单来自 ComfyUI，全部默认启用", () => {
  it("目录去重后按名排序，带展示 label 与每目录计数", async () => {
    const res = await caller().configList();
    expect(res.folders.map((f) => f.folder)).toEqual(["checkpoints", "vae"]);
    expect(res.folders.map((f) => f.type)).toEqual(["checkpoints", "vae"]);
    expect(res.folders[0]).toMatchObject({ label: "Checkpoint", count: 3 });
    expect(res.folders[1]).toMatchObject({ label: "VAE", count: 2 });
  });

  it("非模型用途的目录（custom_nodes）同刀排除，不以 count=0 挂在目录列上（ISSUE #3368）", async () => {
    comfy.listModelFolders.mockReturnValueOnce([
      "vae",
      "checkpoints",
      "custom_nodes",
      "Custom Nodes",
    ]);
    const res = await caller().configList();
    expect(res.folders.map((f) => f.folder)).toEqual(["checkpoints", "vae"]);
  });

  it("ComfyUI 不可达时降级成 false，不让模型库 500", async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error("ECONNREFUSED"));
    const res = await caller().configList();
    expect(res.comfyReachable).toBe(false);
    expect(res.folders.length).toBeGreaterThan(0);
  });

  /**
   * 可达性必须走全库唯一口径 `probeBaseOnce`，而不是 `fetch(根路径) + res.ok`：
   * 后者把 HTTP 500 读成「进程没起」，而显存爆掉的 ComfyUI 仍然活着（ISSUE #685）。
   * 两条断言各钉一半 —— 只钉「500 算活」的话，改回探根路径 + `catch(()=>false)` 也能过。
   */
  it("存活判据走 /system_stats 且「连上即存活」（500 不算未连接）", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response("", { status: 500 }));
    const res = await caller().configList();
    expect(res.comfyReachable).toBe(true);
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe("http://127.0.0.1:8188/system_stats");
  });

  it("comfyuiPathConfigured 反映设置里的路径（空白串算没配）", async () => {
    expect((await caller().configList()).comfyuiPathConfigured).toBe(true);
    settings.getSettingsSync.mockReturnValueOnce({ comfyuiPath: "   " });
    expect((await caller().configList()).comfyuiPathConfigured).toBe(false);
  });
});

describe("model.list / sync —— 上下文与透传", () => {
  it("同步扫描全部目录，不再按用户挑目录", async () => {
    const res = await caller().sync();
    expect(scan.syncModels).toHaveBeenCalledWith();
    expect(res).toEqual({ ok: true, count: 7 });
  });

  it("列表把 input 原样给仓储；不传时是空对象而不是 undefined", async () => {
    const list = vi
      .spyOn(modelRepository, "list")
      /* SAFETY: 类型断言已复核 */
      .mockResolvedValue({ rows: [], total: 0 });
    await caller().list({ type: "checkpoints", q: "sd" });
    expect(list).toHaveBeenCalledWith({ type: "checkpoints", q: "sd" });
    await caller().list();
    expect(list.mock.lastCall?.[0]).toEqual({});
    list.mockRestore();
  });

  it("列表回包带磁盘定位（路径 / 体积 / 所在目录）#5817", async () => {
    const list = vi
      .spyOn(modelRepository, "list")
      /* SAFETY: 类型断言已复核 */
      .mockResolvedValue({ rows: [modelRow()], total: 1 });
    const res = await caller().list();
    expect(files.enrichModelFiles).toHaveBeenCalledWith([modelRow()], String.raw`G:\ComfyUI`);
    expect(res.models[0]).toMatchObject({
      filePath: String.raw`G:\ComfyUI\models\x\a.safetensors`,
      fileSize: 1024,
      folderPath: String.raw`G:\ComfyUI\models\x`,
    });
    list.mockRestore();
  });
});

describe("model.references / delete —— 引用与删除闸门（#5817）", () => {
  it("reveal 用模型根白名单，而不是设置页的「检出目录内」", async () => {
    const target = String.raw`D:\ComfyUI\models\loras\a.safetensors`;
    await expect(caller().reveal({ path: target })).resolves.toMatchObject({ ok: true });
    expect(files.resolveModelFileRoots).toHaveBeenCalledWith(String.raw`G:\ComfyUI`);
    expect(reveal.revealPathInFileManager).toHaveBeenCalledWith(target, expect.any(Function));
  });

  it("references 按文件名查在线工作流；行不存在回 NOT_FOUND", async () => {
    const find = vi
      .spyOn(modelRepository, "findById")
      .mockResolvedValueOnce(modelRow())
      .mockResolvedValueOnce(null);
    const refs = vi
      .spyOn(workflowTemplateRepository, "listReferencingModel")
      /* SAFETY: 类型断言已复核 */
      .mockResolvedValue([{ id: "w1", name: "角色三视图", userId: "u1" }]);

    await expect(caller().references({ id: "m1" })).resolves.toEqual({
      workflows: [{ id: "w1", name: "角色三视图", userId: "u1" }],
    });
    expect(refs).toHaveBeenCalledWith("AntiPlastic.safetensors");
    await expect(caller().references({ id: "missing" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    find.mockRestore();
    refs.mockRestore();
  });

  it("有引用时删除被拒，且不碰库行 / 磁盘", async () => {
    const find = vi.spyOn(modelRepository, "findById").mockResolvedValue(modelRow());
    const refs = vi
      .spyOn(workflowTemplateRepository, "listReferencingModel")
      /* SAFETY: 类型断言已复核 */
      .mockResolvedValue([{ id: "w1", name: "角色三视图", userId: "u1" }]);
    const remove = vi.spyOn(modelRepository, "delete").mockResolvedValue();

    await expect(caller().delete({ id: "m1" })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect(remove).not.toHaveBeenCalled();
    expect(files.findModelFile).not.toHaveBeenCalled();
    find.mockRestore();
    refs.mockRestore();
    remove.mockRestore();
  });

  it("无引用时删磁盘文件 + 库行；文件不存在时只删库行", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "model-delete-"));
    const file = path.join(dir, "AntiPlastic.safetensors");
    fs.writeFileSync(file, "x");
    const find = vi.spyOn(modelRepository, "findById").mockResolvedValue(modelRow());
    const refs = vi
      .spyOn(workflowTemplateRepository, "listReferencingModel")
      /* SAFETY: 类型断言已复核 */
      .mockResolvedValue([]);
    const remove = vi.spyOn(modelRepository, "delete").mockResolvedValue();
    files.findModelFile.mockReturnValueOnce({
      filePath: file,
      folderPath: dir,
      fileSize: 1,
    });

    await expect(caller().delete({ id: "m1" })).resolves.toEqual({
      ok: true,
      deletedFile: true,
    });
    expect(fs.existsSync(file)).toBe(false);
    expect(remove).toHaveBeenCalledWith("m1");

    files.findModelFile.mockReturnValueOnce({
      filePath: null,
      folderPath: null,
      fileSize: null,
    });
    await expect(caller().delete({ id: "m1" })).resolves.toEqual({
      ok: true,
      deletedFile: false,
    });
    fs.rmSync(dir, { recursive: true, force: true });
    find.mockRestore();
    refs.mockRestore();
    remove.mockRestore();
  });
});

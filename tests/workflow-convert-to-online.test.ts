/**
 * 本地工作流「另存为在线版本」的行为契约（#5634，原 #4372 / #5394）。
 *
 * 复制语义：本地行原地不动（继续跟踪磁盘文件），同名在线行 find-or-create：
 * 1) 转云端 / 转官方都新建对应 origin 的在线行，本地行 sourcePath 原样保留；
 * 2) 磁盘文件仍被本地行引用 ⇒ 不再落入 localPending（对比「移动」语义的回归）；
 * 3) 重复转换只更新同 origin 的在线行，不重复建行；
 * 4) 官方 / 云端两种在线形态可以同名并存（磁盘 + 官方 + 云端三行）；
 * 5) 已是在线行 / 不存在 / 越权行的出口不变（converted:false / NOT_FOUND）。
 * 全部走真 router + 内存 SQLite（tests/helpers/test-db），目录推导用真实
 * deriveComfyuiWorkflowsDir（临时目录搭出 ComfyUI/user/default/workflows 布局）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as LoggerModule from "~/lib/core/logger";
import type * as AppSettingsModule from "~/lib/app-settings/app-settings.server";
import type * as BuiltinWorkflowStore from "~/lib/workflow/builtin-workflows/store.server";

const { getSettingsMock } = vi.hoisted(() => ({
  getSettingsMock: vi.fn(() => ({ comfyuiPath: "" })),
}));

/* mock 边界的实现体在 ./helpers/wire-mock-boundary（与同族测试共用一份），
 * 这里只留 vi.mock 声明（vitest 会 hoist 到 import 之前）。 */
vi.mock("~/server/db", async () => {
  const { dbMockBoundary } = await import("./helpers/wire-mock-boundary");
  return dbMockBoundary();
});
vi.mock("~/server/better-auth", async () => {
  const { sessionMockBoundary } = await import("./helpers/wire-mock-boundary");
  return sessionMockBoundary();
});
vi.mock("~/lib/core/logger", async (importOriginal) => {
  const { loggerMockBoundary } = await import("./helpers/wire-mock-boundary");
  return loggerMockBoundary(await importOriginal<typeof LoggerModule>());
});
/* 设置只回本用例关心的那一格（comfyuiPath），故意不满型 —— 就地行级豁免
 * （B5 清账：文件级豁免收到行级）。 */
vi.mock("~/lib/app-settings/app-settings.server", async (importOriginal) => {
  const mod = await importOriginal<typeof AppSettingsModule>();
  return {
    ...mod,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 类型层无法表达此处形状（测试夹具或边界已自行校验），刻意断言
    getSettingsSync: getSettingsMock as unknown as typeof mod.getSettingsSync,
  };
});
/* 不读真实 .env：否则本机 LOCAL_WORKFLOWS_PATH 会把真实目录扫进 localPending，
 * 污染「localPending 恰好含这一个文件」的断言。 */
vi.mock("~/lib/envfile", () => ({ readEnvVar: () => null }));
/* 官方固件写回是真实落盘（#5869），本文件只验「另存为官方」的 DB 复制语义，
 * 固件写回的落盘行为由 store.server 的专项测试覆盖 —— 这里打桩，避免测试
 * 把带桩 RAW 的工作流写进仓库固件目录。 */
vi.mock("~/lib/workflow/builtin-workflows/store.server", async (importOriginal) => {
  const mod = await importOriginal<typeof BuiltinWorkflowStore>();
  return {
    ...mod,
    saveBuiltinWorkflow: vi.fn(() =>
      Promise.resolve({ saved: true, key: "fixture", relPath: "fixture.json" }),
    ),
    isOfficialFirmwareId: vi.fn(() => Promise.resolve(false)),
  };
});

import { buildWorkflowTree } from "~/components/studio/workflow-library/workflow-tree";
import { createCallerFactory } from "~/server/api/trpc";
import { workflowRouter } from "~/server/api/routers/workflow";
import { getTestDb, seedUser, seedWorkflowTemplate } from "./helpers/test-db";
import { errorEnvelope, makeCtx } from "./helpers/trpc";

const createCaller = createCallerFactory(workflowRouter);
const tdb = getTestDb();
const USER = "user-a";

const RAW = { nodes: [{ id: "1", type: "KSampler" }] };

let workflowsDir = "";

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  /* 搭一个真实存在的 ComfyUI 工作流目录：<root>/ComfyUI/user/default/workflows。
   * deriveComfyuiWorkflowsDir 按「root 优先、root/ComfyUI 回退」逐个试存在性，
   * 这里让第二个候选命中 —— 推导逻辑本身不被 mock，扫得出才算数。 */
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wf-convert-"));
  const comfyuiRoot = path.join(home, "comfyui-root");
  workflowsDir = path.join(comfyuiRoot, "ComfyUI", "user", "default", "workflows");
  fs.mkdirSync(workflowsDir, { recursive: true });
  getSettingsMock.mockReturnValue({ comfyuiPath: comfyuiRoot });
  seedUser(tdb, { id: USER, email: "a@test.dev" });
});

/** 造一个绑定磁盘文件的本地工作流：文件真实存在于扫描根下。 */
function seedLocalWorkflow(id: string, name: string, modelTags?: Array<string>) {
  const sourcePath = path.join(workflowsDir, `${name}.json`);
  fs.writeFileSync(sourcePath, JSON.stringify(RAW));
  seedWorkflowTemplate(tdb, {
    id,
    userId: USER,
    name,
    taskType: "T2I",
    modes: '["T2I"]',
    rawJson: RAW,
    paramMap: { "source.mode:T2I": { prompt: "1:1" } },
    sourcePath,
    sourceMtime: 1000,
    sourceChecksum: "oldchecksum",
    ...(modelTags === undefined
      ? {}
      : {
          modelTags: modelTags.map((tagName, i) => ({
            id: `tag-${id}-${i}`,
            name: tagName,
            userId: USER,
          })),
        }),
  });
  return { id, sourcePath };
}

function rowsOfName(name: string) {
  return tdb.$tables.workflowTemplates.filter((row) => row["name"] === name);
}

describe("本地工作流另存为云端版（#5634 / 原 #4372）", () => {
  it("复制语义：本地行保留磁盘跟踪，另建云端行", async () => {
    const { id, sourcePath } = seedLocalWorkflow("wf-1", "本地工作流");
    const caller = createCaller(makeCtx());

    const res = await caller.convertToOnline({ id });
    expect(res.ok).toBe(true);
    expect(res.converted).toBe(true);
    expect(res.created).toBe(true);
    expect(res.twinId).not.toBe(id);

    const all = rowsOfName("本地工作流");
    expect(all).toHaveLength(2);
    const local = all.find((row) => row["id"] === id);
    expect(local?.["sourcePath"]).toBe(sourcePath);
    expect(local?.["sourceMtime"]).toBe(1000);
    expect(local?.["sourceChecksum"]).toBe("oldchecksum");
    const cloud = all.find((row) => row["id"] !== id);
    expect(cloud?.["sourcePath"]).toBeNull();
    expect(cloud?.["origin"]).toBe("cloud");
    expect(cloud?.["rawJson"]).toEqual(RAW);
    expect(cloud?.["paramMap"]).toEqual({ "source.mode:T2I": { prompt: "1:1" } });
    expect(cloud?.["modes"]).toBe('["T2I"]');
  });

  it("转换后列表同时保留磁盘行与云端行，磁盘文件不再落入未载入池", async () => {
    const { id, sourcePath } = seedLocalWorkflow("wf-2", "转云端工作流");
    const caller = createCaller(makeCtx());

    await caller.convertToOnline({ id });

    const after = await caller.list(undefined);
    const localRow = after.workflows.find((w) => w.id === id);
    expect(localRow?.source).toBe("disk");
    const cloudRow = after.workflows.find((w) => w.name === "转云端工作流" && w.id !== id);
    expect(cloudRow?.source).toBe("cloud");
    expect(after.localPending.some((p) => p.sourcePath === sourcePath)).toBe(false);
  });

  it("重复转换只更新同一条云端行（不重复建行）", async () => {
    const { id } = seedLocalWorkflow("wf-3", "幂等云端工作流");
    const caller = createCaller(makeCtx());
    const first = await caller.convertToOnline({ id });
    // #5732：同名目标已存在时必须显式确认策略，避免静默覆盖。
    const second = await caller.convertToOnline({ id, strategy: "overwrite" });

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.twinId).toBe(first.twinId);
    // overwrite 会保留一条“覆盖前快照”（禁用），同名在线/本地两行仍各一条。
    const rows = rowsOfName("幂等云端工作流");
    expect(rows).toHaveLength(2);
    const snapshot = tdb.$tables.workflowTemplates.find(
      (row) =>
        !row["enabled"] &&
        typeof row["name"] === "string" &&
        row["name"].includes("幂等云端工作流（覆盖前快照"),
    );
    expect(snapshot).toBeTruthy();
  });
});

describe("本地工作流另存为官方版（#5394 / #5634）", () => {
  it("复制语义：本地行保留，官方行 origin=official", async () => {
    const { id, sourcePath } = seedLocalWorkflow("wf-official", "转官方工作流");
    const caller = createCaller(makeCtx());

    const res = await caller.convertToOfficial({ id });
    expect(res.ok).toBe(true);
    expect(res.converted).toBe(true);
    expect(res.created).toBe(true);

    const all = rowsOfName("转官方工作流");
    expect(all).toHaveLength(2);
    expect(all.find((row) => row["id"] === id)?.["sourcePath"]).toBe(sourcePath);
    const official = all.find((row) => row["id"] !== id);
    expect(official?.["sourcePath"]).toBeNull();
    expect(official?.["origin"]).toBe("official");

    const list = (await caller.list(undefined)).workflows.filter((w) => w.name === "转官方工作流");
    expect(list.map((row) => row.source).sort()).toEqual(["disk", "official"]);
  });

  it("官方 / 云端同名三行并存（磁盘 + 官方 + 云端）", async () => {
    const { id } = seedLocalWorkflow("wf-three", "三态工作流");
    const caller = createCaller(makeCtx());

    await caller.convertToOfficial({ id });
    await caller.convertToOnline({ id });

    const all = rowsOfName("三态工作流");
    expect(all).toHaveLength(3);
    expect(all.filter((row) => row["id"] === id)).toHaveLength(1);
    /* origin 只能和「在线行」一起读：本地行的 origin 列留着导入时的 default，
     * 真正判来源的是 sourcePath 是否为空。 */
    const online = all.filter((row) => row["sourcePath"] === null);
    expect(online.filter((row) => row["origin"] === "official")).toHaveLength(1);
    expect(online.filter((row) => row["origin"] === "cloud")).toHaveLength(1);
    expect(all.filter((row) => row["sourcePath"] !== null)).toHaveLength(1);
  });

  it("已是在线的行重复转换幂等（converted:false）", async () => {
    const { id } = seedLocalWorkflow("wf-online-idem", "幂等在线工作流");
    const caller = createCaller(makeCtx());
    await caller.convertToOfficial({ id });
    const official = rowsOfName("幂等在线工作流").find((row) => row["id"] !== id);
    const officialId = typeof official?.["id"] === "string" ? official["id"] : "";

    expect(await caller.convertToOfficial({ id: officialId })).toEqual({
      ok: true,
      converted: false,
    });
  });

  it("不存在的 id → NOT_FOUND", async () => {
    const caller = createCaller(makeCtx());
    expect((await errorEnvelope(caller.convertToOfficial({ id: "no-such" }))).code).toBe(
      "NOT_FOUND",
    );
  });

  it("转为官方保留本地行的模型标签，不落进「未标记模型」（ISSUE 7606）", async () => {
    const { id } = seedLocalWorkflow("wf-tag", "带标签转官方", ["Flux3 Image Klein"]);
    const caller = createCaller(makeCtx());

    await caller.convertToOfficial({ id });

    const list = (await caller.list(undefined)).workflows.filter((w) => w.name === "带标签转官方");
    expect(list).toHaveLength(2);
    for (const row of list) {
      expect(row.modelTags, `来源 ${row.source} 应保留模型标签`).toEqual(["Flux3 Image Klein"]);
    }
    const tree = buildWorkflowTree("model", list);
    expect(tree.map((n) => n.label)).toEqual(["Flux3 Image Klein"]);
    expect(tree[0]?.children).toHaveLength(2);
  });

  it("同名覆盖转官方也把模型标签带到目标行（ISSUE 7606）", async () => {
    const { id } = seedLocalWorkflow("wf-tag-ow", "覆盖带标签", ["MiniMax H3 Image"]);
    const caller = createCaller(makeCtx());
    await caller.convertToOfficial({ id });
    /* 改本地标签后再以 overwrite 覆盖同名官方行，目标行应跟着更新为新标签。 */
    await caller.update({ id, modelTags: ["Flux3 Image Klein"] });
    await caller.convertToOfficial({ id, strategy: "overwrite" });

    const list = (await caller.list(undefined)).workflows.filter((w) => w.name === "覆盖带标签");
    const official = list.find((w) => w.source === "official");
    const disk = list.find((w) => w.source === "disk");
    expect(disk?.modelTags).toEqual(["Flux3 Image Klein"]);
    expect(official?.modelTags).toEqual(["Flux3 Image Klein"]);
  });
});

describe("转换的鉴权与幂等边界", () => {
  it("他人（越权）的行同样 NOT_FOUND", async () => {
    seedUser(tdb, { id: "user-b", email: "b@test.dev" });
    seedWorkflowTemplate(tdb, {
      id: "wf-other",
      userId: "user-b",
      name: "别人的工作流",
      sourcePath: path.join(workflowsDir, "other.json"),
    });
    const caller = createCaller(makeCtx());
    expect((await errorEnvelope(caller.convertToOnline({ id: "wf-other" }))).code).toBe(
      "NOT_FOUND",
    );
    expect((await errorEnvelope(caller.convertToOfficial({ id: "wf-other" }))).code).toBe(
      "NOT_FOUND",
    );
  });
});

/**
 * FR-AL-04 资产手工上传（项目档）与按参数快照重生成计划（asset.regeneratePlan）用例。
 * mock：db（真 Drizzle 内存库）、better-auth、logger、asset-store（不碰真盘）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));
vi.mock("~/lib/core/logger", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("~/lib/media/asset-store", () => ({
  copyIntoAssetStore: vi.fn((_sourceUrl: string, assetId: string) => {
    return `/api/generated/assets/${assetId}/out.png`;
  }),
  removeAssetStoreDir: vi.fn(() => Promise.resolve(undefined)),
  writeBufferIntoAssetStore: vi.fn(
    (_buffer: Buffer, assetId: string, extension: string) =>
      `/api/generated/assets/${assetId}/remote.${extension}`,
  ),
}));

import { createCallerFactory } from "~/server/api/trpc";
import { assetRouter } from "~/server/api/routers/asset";
import {
  getTestDb,
  seedTask,
  seedUser,
  seedWorkflowTemplate,
  type TestDb,
} from "../../../../tests/helpers/test-db";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(assetRouter);
const tdb: TestDb = getTestDb();
const caller = () => createCaller(makeCtx());

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
  seedUser(tdb, { id: "user-b", email: "b@test.dev" });
});

const pngDataUrl = `data:image/png;base64,${Buffer.from([1, 2, 3]).toString("base64")}`;

describe("asset.createFromUpload —— 项目档上传（FR-AL-04）", () => {
  it("按所选项目与分类落行，项目隔离生效", async () => {
    const res = await caller().createFromUpload({
      category: "character",
      dataUrl: pngDataUrl,
      fileName: "项目角色.png",
      projectId: "proj-1",
      scope: "project",
      subdir: "主角",
    });
    expect(res).toEqual({ created: 1, duplicated: 0, skipped: 0 });
    const rows = await caller().list({
      category: "character",
      projectId: "proj-1",
      scope: "project",
    });
    expect(rows.items).toHaveLength(1);
    expect(rows.items[0]).toMatchObject({
      name: "项目角色",
      projectId: "proj-1",
      scope: "project",
      subdir: "主角",
    });
    const other = await caller().list({
      category: "character",
      projectId: "proj-other",
      scope: "project",
    });
    expect(other.items).toHaveLength(0);
  });
});

const IO = {
  "1::widget::prompt": {
    direction: "input",
    kind: "widget",
    name: "text",
    nodeId: "1",
    type: "STRING",
  },
  "2::widget::negative": {
    direction: "input",
    kind: "widget",
    name: "text",
    nodeId: "2",
    type: "STRING",
  },
  "3::widget::seed": {
    direction: "input",
    kind: "widget",
    name: "seed",
    nodeId: "3",
    type: "INT",
  },
  "4::widget::aspect": {
    direction: "input",
    kind: "widget",
    name: "aspect_ratio",
    nodeId: "4",
    options: ["16:9", "1:1"],
    type: "COMBO",
  },
};
const PARAM_MAP = {
  source: {
    "mode:T2I": {
      negative: "2::widget::negative",
      prompt: "1::widget::prompt",
      seed: "3::widget::seed",
      "size-aspect": "4::widget::aspect",
    },
  },
};

async function seedAssetTask(id: string, params: Record<string, unknown>) {
  seedTask(tdb, {
    id,
    userId: "user-a",
    prompt: "霓虹雨夜的赛博朋克街景",
    negativePrompt: "模糊",
    params,
    workflowName: "flux-dev",
    images: [{ localPath: `/api/generated/${id}/a.png`, mediaType: "image" }],
  });
  await caller().createFromTask({ category: "reference", scope: "public", taskId: id });
  const list = await caller().list({ category: "reference", scope: "public" });
  const asset = list.items.find((item) => item.name.includes("霓虹雨夜"));
  if (asset === undefined) {
    throw new Error("入库后应能查到资产");
  }
  return asset.id;
}

describe("asset.regeneratePlan —— 按参数快照重生成（FR-AL-04）", () => {
  it("入库一张图 → 快照逐字段对照，预填参数等于快照", async () => {
    seedWorkflowTemplate(tdb, {
      id: "wf-1",
      name: "flux-dev",
      userId: "user-a",
      workflowIO: IO,
      paramMap: PARAM_MAP,
      taskType: "T2I",
    });
    const assetId = await seedAssetTask("task-regen", {
      seed: 871_224_519,
      workflow: "wf-1",
      workflowInputs: [{ name: "aspect_ratio", nodeId: "4", value: "16:9" }],
    });
    const plan = await caller().regeneratePlan({ id: assetId });
    expect(plan.workflowFound).toBe(true);
    expect(plan.workflowName).toBe("flux-dev");
    expect(plan.unmatched).toEqual([]);
    expect(plan.prefill.inputs).toEqual({
      "aspect-ratio": "16:9",
      negative: "模糊",
      prompt: "霓虹雨夜的赛博朋克街景",
      seed: "871224519",
    });
    expect(plan.prefill.workflowId).toBe("wf-1");
    expect(plan.prefill.sourceAssetId).toBe(assetId);
    expect(plan.newSeed).not.toBe(871_224_519);
    expect(plan.newSeedPrefill?.inputs.seed).toBe(String(plan.newSeed));
    expect(plan.fields.find((field) => field.id === "workflow")?.status).toBe("same");
    expect(plan.fields.find((field) => field.id === "prompt")?.nextValue).toBe(
      "霓虹雨夜的赛博朋克街景",
    );
  });

  it("工作流已不存在：明确说明工作流缺失，参数仍可预填", async () => {
    const assetId = await seedAssetTask("task-gone-wf", {
      prompt: "快照提示词",
      seed: 42,
      workflow: "wf-gone",
    });
    const plan = await caller().regeneratePlan({ id: assetId });
    expect(plan.workflowFound).toBe(false);
    expect(plan.workflowMessage).toContain("工作流已不存在或不可用");
    expect(plan.prefill.workflowId).toBeUndefined();
    expect(plan.prefill.inputs.prompt).toBe("霓虹雨夜的赛博朋克街景");
    expect(plan.fields.find((field) => field.id === "workflow")?.status).toBe("missing");
    expect(plan.warnings).toContain(plan.workflowMessage);
  });

  it("端口改名 / 未连线：逐字段标出接不上，复用服务端未匹配读数", async () => {
    seedWorkflowTemplate(tdb, {
      id: "wf-renamed",
      name: "改名工作流",
      userId: "user-a",
      workflowIO: {
        "1::widget::prompt": IO["1::widget::prompt"],
        "2::widget::negative": IO["2::widget::negative"],
        "4::widget::aspect": IO["4::widget::aspect"],
      },
      paramMap: {
        source: {
          "mode:T2I": {
            negative: "2::widget::negative",
            prompt: "1::widget::prompt",
            "size-aspect": "4::widget::aspect",
          },
        },
      },
      taskType: "T2I",
    });
    const assetId = await seedAssetTask("task-unmatched", {
      seed: 42,
      workflow: "wf-renamed",
      workflowInputs: [{ name: "aspect_ratio", nodeId: "4", value: "16:9" }],
    });
    const plan = await caller().regeneratePlan({ id: assetId });
    expect(plan.unmatched).toContain("seed");
    expect(plan.unmatchedMessage).toContain("种子");
    const seedField = plan.fields.find((field) => field.id === "seed");
    expect(seedField?.status).toBe("unmatched");
    expect(seedField?.nextValue).toBe("接不上（沿用工作流默认值）");
  });
});

// run.start 启动前工作流校验与项目默认回落：缺类 / 失效 id 在写 run 之前拒绝。
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/server/agent/run-engine", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory26(),
);
vi.mock("~/server/agent/review", () => ({
  autoselectShotImage: vi.fn(),
  regenerateShot: vi.fn(),
  reviewContent: vi.fn(),
  reviewScript: vi.fn(),
  reviewShotImage: vi.fn(),
  reviewShotVideo: vi.fn(),
  reviseScript: vi.fn(),
}));
vi.mock("~/server/workshop/repository", () => ({ bindEpisodeToProject: vi.fn() }));

import { createCallerFactory } from "~/server/api/trpc";
import { runRouter } from "~/server/api/routers/run";
import { productionRepository } from "~/lib/core/repository-production";
import { getTestDb, seedUser, seedWorkflowTemplate } from "../../../../tests/helpers/test-db";
import { errorEnvelope, makeCtx } from "../../../../tests/helpers/trpc";
import { asRecord } from "~/lib/is-record";
import {
  TEST_IMAGE_WORKFLOW_ID,
  TEST_VIDEO_WORKFLOW_ID,
} from "../../../../tests/helpers/run-workflows";

const createCaller = createCallerFactory(runRouter);
const tdb = getTestDb();

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
});

async function seedProduction(id: string, workflowDefaults?: unknown) {
  await productionRepository.upsertForUser("user-a", {
    id,
    title: "T",
    type: "short_video",
    tone: "",
    logline: "",
    scriptMarkdown: "",
    scenes: [],
    characters: [],
    shots: [],
    progress: { stage: "script", rendered: false },
    workflowDefaults,
  });
}

describe("run.start 工作流启动前校验", () => {
  it("全新项目未配 / 未传工作流 → 一次列出缺图类与视频类，且不写 run", async () => {
    await seedProduction("proj_empty");
    const env = await errorEnvelope(createCaller(makeCtx()).start({ projectId: "proj_empty" }));
    expect(env.code).toBe("PRECONDITION_FAILED");
    expect(env.message).toContain("缺少图类工作流");
    expect(env.message).toContain("缺少视频类工作流");
    expect(env.message).toContain("项目设置");
    expect(env.message).toContain("--image-workflow");
    const row = await productionRepository.getForUser("user-a", "proj_empty");
    expect(asRecord(row?.run)?.["status"] ?? "idle").toBe("idle");
  });

  it("传了已删除 / 已停用 / 别人的工作流 id → 点名失效原因", async () => {
    await seedProduction("proj_bad");
    seedWorkflowTemplate(tdb, {
      id: "wf-disabled",
      name: "停用的图",
      taskType: "T2I",
      userId: "user-a",
      enabled: false,
    });
    seedWorkflowTemplate(tdb, {
      id: "wf-other",
      name: "别人的视频",
      taskType: "I2V",
      userId: "user-b",
    });
    const env = await errorEnvelope(
      createCaller(makeCtx()).start({
        projectId: "proj_bad",
        imageWorkflowId: "wf-disabled",
        videoWorkflowId: "wf-other",
      }),
    );
    expect(env.code).toBe("PRECONDITION_FAILED");
    expect(env.message).toContain("wf-disabled");
    expect(env.message).toContain("wf-other");
    expect(env.message).toContain("不存在、已停用或无权使用");
  });

  it("未传参数时取项目默认，并把生效 id 写进 run", async () => {
    await seedProduction("proj_defaults", {
      imageWorkflowId: TEST_IMAGE_WORKFLOW_ID,
      ttsWorkflowId: "wf-tts-default",
      videoWorkflowId: TEST_VIDEO_WORKFLOW_ID,
    });
    seedWorkflowTemplate(tdb, {
      id: TEST_IMAGE_WORKFLOW_ID,
      name: "图",
      taskType: "T2I",
      userId: "user-a",
    });
    seedWorkflowTemplate(tdb, {
      id: TEST_VIDEO_WORKFLOW_ID,
      name: "视频",
      taskType: "I2V",
      userId: "user-a",
    });
    const res = await createCaller(makeCtx()).start({ projectId: "proj_defaults" });
    expect(res.run.status).toBe("running");
    expect(res.run.imageWorkflowId).toBe(TEST_IMAGE_WORKFLOW_ID);
    expect(res.run.videoWorkflowId).toBe(TEST_VIDEO_WORKFLOW_ID);
    expect(res.run.ttsWorkflowId).toBe("wf-tts-default");
  });

  it("显式入参覆盖项目默认", async () => {
    await seedProduction("proj_override", {
      imageWorkflowId: TEST_IMAGE_WORKFLOW_ID,
      videoWorkflowId: TEST_VIDEO_WORKFLOW_ID,
    });
    seedWorkflowTemplate(tdb, {
      id: TEST_IMAGE_WORKFLOW_ID,
      name: "图",
      taskType: "T2I",
      userId: "user-a",
    });
    seedWorkflowTemplate(tdb, {
      id: TEST_VIDEO_WORKFLOW_ID,
      name: "视频",
      taskType: "I2V",
      userId: "user-a",
    });
    seedWorkflowTemplate(tdb, {
      id: "wf-video-override",
      name: "指定视频",
      taskType: "I2V",
      userId: "user-a",
    });
    const res = await createCaller(makeCtx()).start({
      projectId: "proj_override",
      videoWorkflowId: "wf-video-override",
      ttsWorkflowId: "wf-tts-input",
    });
    expect(res.run.videoWorkflowId).toBe("wf-video-override");
    expect(res.run.ttsWorkflowId).toBe("wf-tts-input");
    expect(res.run.imageWorkflowId).toBe(TEST_IMAGE_WORKFLOW_ID);
  });
});

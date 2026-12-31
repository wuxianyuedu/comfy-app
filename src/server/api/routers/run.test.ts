/**
 * run 控制端点集成测试（Phase 6 地基）：run 生命周期 + 由纯规划器回显的「下一步动作」。
 * mock 边界：~/server/db（内存替身）、~/server/better-auth（authedProcedure 走 makeCtx 注入的
 * 固定用户，不经真实会话）。repository 用真实实现，run 落在 production.run 列。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
// start/approve/resume 会 fire-and-forget 拉起执行引擎；端点测试只验状态回显，mock 掉引擎避免真跑。
vi.mock("~/server/agent/run-engine", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory26(),
);
// 评审 / 重生成的落库逻辑在 review.test.ts 覆盖；此处只验端点的入参校验 + 委派 seam。
const { reviewContent, regenerateShot, reviewScript, reviewShotImage, reviseScript } = vi.hoisted(
  () => ({
    reviewContent: vi.fn(() => ({
      pass: false,
      issues: ["含混"],
      suggestion: "更具体",
      scoredAt: "t",
    })),
    regenerateShot: vi.fn(() => undefined),
    reviewScript: vi.fn(() => ({
      verdict: {
        pass: true,
        issues: [],
        suggestion: "",
        scoredAt: "t2",
        scores: { structure: { score: 4, note: "结构完整" } },
        rubricVersion: "script-v1",
      },
      history: [],
    })),
    reviewShotImage: vi.fn(() => ({
      pass: true,
      issues: [],
      suggestion: "",
      scoredAt: "t3",
      scores: { artifacts: { score: 4, note: "无崩" } },
      rubricVersion: "shotImage-v1",
    })),
    reviseScript: vi.fn(() => "# 改写后的剧本"),
  }),
);
vi.mock("~/server/agent/review", () => ({
  autoselectShotImage: vi.fn(() => ({
    winnerTaskId: "task-w",
    winnerImageUrl: "/generated/task-w/1.png",
    winnerVerdict: { pass: true, issues: [], suggestion: "", scoredAt: "" },
    candidates: [],
  })),
  reviewContent,
  regenerateShot,
  reviewScript,
  reviewShotImage,
  reviseScript,
}));

import { createCallerFactory } from "~/server/api/trpc";
import { asRecord, isPlainRecord } from "~/lib/is-record";
import { runRouter } from "~/server/api/routers/run";
import { productionRepository } from "~/lib/core/repository-production";
import { scriptDigestOf } from "~/lib/production/run-types";
import { normalizeProductionRun } from "~/lib/production/run-normalize";
import { normalizeScriptReviewState } from "~/lib/production/review-types";
import { getTestDb, seedUser } from "../../../../tests/helpers/test-db";
import {
  seedProductionWithWorkflows,
  TEST_IMAGE_WORKFLOW_ID,
  TEST_IMAGE_WORKFLOW_ID_ALT,
  TEST_VIDEO_WORKFLOW_ID,
} from "../../../../tests/helpers/run-workflows";
import { errorEnvelope, makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(runRouter);
/** production 行的 shots JSON 列按记录视图读：只判「数组且条目是对象」，
 *  字段交给 expect 断言（写入端是引擎自己；损坏条目不参与断言）。 */
function shotRows(row: { shots: unknown } | null | undefined): Array<Record<string, unknown>> {
  const raw: unknown = row?.shots;
  return Array.isArray(raw) ? raw.filter(isPlainRecord) : [];
}
function characterRows(
  row: { characters: unknown } | null | undefined,
): Array<Record<string, unknown>> {
  const raw: unknown = row?.characters;
  return Array.isArray(raw) ? raw.filter(isPlainRecord) : [];
}
const tdb = getTestDb();

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
});

/** 建一条生产数据行（工坊会写的那几列）+ 可用图类/视频类默认工作流，返回 id。 */
async function seedProduction(
  id: string,
  over: Partial<{
    characters: Array<unknown>;
    scriptMarkdown: string;
    shots: Array<unknown>;
  }> = {},
) {
  return seedProductionWithWorkflows(tdb, "user-a", id, over);
}

describe("run.status", () => {
  it("无生产数据行 → idle + 空动作", async () => {
    const res = await createCaller(makeCtx()).status({
      projectId: "proj_none",
    });
    expect(res.run.status).toBe("idle");
    expect(res.action).toEqual({ kind: "idle" });
  });

  it("有内容但 run 未启动（idle）→ 仍回 idle（引擎不动作）", async () => {
    await seedProduction("proj_1", { scriptMarkdown: "# 剧本" });
    const res = await createCaller(makeCtx()).status({ projectId: "proj_1" });
    expect(res.run.status).toBe("idle");
    expect(res.action).toEqual({ kind: "idle" });
  });
});

describe("run.start / 生命周期", () => {
  it("无生产数据 → PRECONDITION_FAILED + 可行动文案", async () => {
    // 码必须是 4xx：写成裸 Error 会被归成 INTERNAL_SERVER_ERROR，而「先在工坊产出内容」这句可行动提示到不了用户面前。
    const env = await errorEnvelope(createCaller(makeCtx()).start({ projectId: "proj_x" }));
    expect(env.code).toBe("PRECONDITION_FAILED");
    expect(env.message).toContain("还没有生产数据");
  });

  it("空项目启动 → running + 下一步 generate_script，并持久化 run", async () => {
    await seedProduction("proj_1");
    const res = await createCaller(makeCtx()).start({
      projectId: "proj_1",
      goal: "一句话",
    });
    expect(res.run.status).toBe("running");
    expect(res.run.approvalMode).toBe("stage"); // 默认档位
    expect(res.run.goal).toBe("一句话");
    expect(res.action).toEqual({ kind: "generate_script" });
    const row = await productionRepository.getForUser("user-a", "proj_1");
    expect(asRecord(row?.run)?.["status"]).toBe("running");
  });

  it("图缺 → 启动后下一步 render_images（只列缺图的镜）", async () => {
    await seedProduction("proj_2", {
      scriptMarkdown: "# 剧本",
      characters: [{ id: "c1", portraitUrl: "/p.png", threeViewUrl: "/t.png" }],
      shots: [
        { id: "a", index: 1, prompt: "p", imageUrl: "/x.png" },
        { id: "b", index: 2, prompt: "p" },
      ],
    });
    const res = await createCaller(makeCtx()).start({ projectId: "proj_2" });
    expect(res.action).toEqual({ kind: "render_images", shotIds: ["b"] });
  });

  it("pause 后 status→paused 且回显 idle；再 resume→running", async () => {
    await seedProduction("proj_3");
    await createCaller(makeCtx()).start({ projectId: "proj_3" });
    const paused = await createCaller(makeCtx()).pause({ projectId: "proj_3" });
    expect(paused.run.status).toBe("paused");
    expect(paused.action).toEqual({ kind: "idle" });
    const resumed = await createCaller(makeCtx()).resume({
      projectId: "proj_3",
    });
    expect(resumed.run.status).toBe("running");
  });

  it("非 awaiting_approval 时 approve 是空操作（不误放行）", async () => {
    await seedProduction("proj_4");
    const res = await createCaller(makeCtx()).approve({ projectId: "proj_4" });
    expect(res.run.status).toBe("idle");
    expect(res.action).toEqual({ kind: "idle" });
  });

  it("cancel → cancelled", async () => {
    await seedProduction("proj_5");
    await createCaller(makeCtx()).start({ projectId: "proj_5" });
    const res = await createCaller(makeCtx()).cancel({ projectId: "proj_5" });
    expect(res.run.status).toBe("cancelled");
  });
});

describe("run.reviewShot / reviewCharacter / regenerateShot", () => {
  it("reviewShot → 委派评审执行器（shot 种类 + 目标 id）并回显 verdict", async () => {
    const res = await createCaller(makeCtx()).reviewShot({
      projectId: "proj_r",
      shotId: "s1",
    });
    expect(reviewContent).toHaveBeenCalledWith("user-a", "proj_r", "shot", "s1");
    expect(res.verdict.pass).toBe(false);
  });

  it("reviewCharacter → 以 character 种类委派", async () => {
    await createCaller(makeCtx()).reviewCharacter({
      projectId: "proj_r",
      characterId: "c1",
    });
    expect(reviewContent).toHaveBeenCalledWith("user-a", "proj_r", "character", "c1");
  });

  it("reviewScript → 委派剧本评审执行器并回显 verdict + 曲线（FR-QA-07 ②）", async () => {
    const res = await createCaller(makeCtx()).reviewScript({
      projectId: "proj_r",
    });
    expect(reviewScript).toHaveBeenCalledWith("user-a", "proj_r");
    expect(res.verdict).toMatchObject({
      pass: true,
      rubricVersion: "script-v1",
    });
    expect(res.history).toEqual([]);
  });

  it("reviseScript → 委派定向改写执行器并回显新剧本（FR-QA-07 ④ · #2478）", async () => {
    const res = await createCaller(makeCtx()).reviseScript({
      projectId: "proj_r",
    });
    expect(reviseScript).toHaveBeenCalledWith("user-a", "proj_r");
    expect(res.markdown).toBe("# 改写后的剧本");
  });

  it("reviewShotImage → 委派视觉评审执行器（P8-2）并回显 verdict（落库到 shot.imageReview）", async () => {
    const res = await createCaller(makeCtx()).reviewShotImage({
      projectId: "proj_r",
      shotId: "s1",
    });
    expect(reviewShotImage).toHaveBeenCalledWith("user-a", "proj_r", "s1");
    expect(res.verdict).toMatchObject({
      pass: true,
      rubricVersion: "shotImage-v1",
    });
  });

  it("regenerateShot(gacha) → 委派重生成，mode 透传，返回 ok", async () => {
    const res = await createCaller(makeCtx()).regenerateShot({
      projectId: "proj_r",
      shotId: "s1",
      mode: "gacha",
    });
    expect(regenerateShot).toHaveBeenCalledWith("user-a", "proj_r", "s1", "gacha", undefined);
    expect(res.ok).toBe(true);
  });

  it("regenerateShot(reprompt + newPrompt) → 把新提示词一并透传", async () => {
    await createCaller(makeCtx()).regenerateShot({
      projectId: "proj_r",
      shotId: "s1",
      mode: "reprompt",
      newPrompt: "改进后的提示词",
    });
    expect(regenerateShot).toHaveBeenCalledWith(
      "user-a",
      "proj_r",
      "s1",
      "reprompt",
      "改进后的提示词",
    );
  });

  it("regenerateShot：mode 非法被入参 schema 拒绝", async () => {
    const badMode: unknown = "乱";
    await expect(
      createCaller(makeCtx()).regenerateShot({
        projectId: "proj_r",
        shotId: "s1",
        // @ts-expect-error -- 故意传非法枚举值的运行期输入，验证 schema 闸门
        mode: badMode,
      }),
    ).rejects.toThrow();
  });
});

// ───────────────── 人工裁决与人工评分（FR-QA-07 人工侧 · #2480） ─────────────────

describe("run 人工侧（#2480）", () => {
  it("setHumanVerdict → 写回 shot.humanVerdict（裁决快照带 rev）", async () => {
    await seedProduction("proj_h", {
      shots: [{ id: "s1", rev: 2, imageUrl: "/x.png" }],
    });
    const res = await createCaller(makeCtx()).setHumanVerdict({
      projectId: "proj_h",
      kind: "shot",
      targetId: "s1",
      pass: false,
      note: "崩了",
    });
    expect(res.humanVerdict).toMatchObject({
      pass: false,
      note: "崩了",
      rev: 2,
    });
    const row = await productionRepository.getForUser("user-a", "proj_h");
    const shot = shotRows(row)[0];
    expect(shot?.["humanVerdict"]).toMatchObject({ pass: false, rev: 2 });
  });

  it("setHumanVerdict → 角色卡同型；目标不存在 → NOT_FOUND", async () => {
    await seedProduction("proj_h", {
      characters: [{ id: "c1", rev: 1 }],
    });
    const res = await createCaller(makeCtx()).setHumanVerdict({
      projectId: "proj_h",
      kind: "character",
      targetId: "c1",
      pass: true,
      note: "",
    });
    expect(res.humanVerdict).toMatchObject({ pass: true, rev: 1 });
    await expect(
      createCaller(makeCtx()).setHumanVerdict({
        projectId: "proj_h",
        kind: "shot",
        targetId: "missing",
        pass: true,
        note: "",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("setHumanCharacterVerdict → 角色裁决带 mode 与 rev 快照（#2623）", async () => {
    await seedProduction("proj_h", {
      characters: [{ id: "c1", rev: 3, name: "阿宁" }],
    });
    const res = await createCaller(makeCtx()).setHumanCharacterVerdict({
      projectId: "proj_h",
      characterId: "c1",
      pass: false,
      note: "衣服不对",
      mode: "reextract",
    });
    expect(res.humanVerdict).toMatchObject({
      pass: false,
      note: "衣服不对",
      rev: 3,
      mode: "reextract",
    });
    let row = await productionRepository.getForUser("user-a", "proj_h");
    expect(characterRows(row)[0]?.["humanVerdict"]).toMatchObject({
      pass: false,
      rev: 3,
      mode: "reextract",
    });

    // 人通过时不带 mode（角色卡不需要返工方式）。
    await createCaller(makeCtx()).setHumanCharacterVerdict({
      projectId: "proj_h",
      characterId: "c1",
      pass: true,
      note: "",
    });
    row = await productionRepository.getForUser("user-a", "proj_h");
    expect(characterRows(row)[0]?.["humanVerdict"]).toMatchObject({ pass: true, rev: 3 });
    expect(characterRows(row)[0]?.["humanVerdict"]).not.toHaveProperty("mode");

    await expect(
      createCaller(makeCtx()).setHumanCharacterVerdict({
        projectId: "proj_h",
        characterId: "missing",
        pass: false,
        note: "",
        mode: "rewrite",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("setHumanRating → 写回 shot.humanRating；不存在的镜头 → NOT_FOUND", async () => {
    await seedProduction("proj_h", { shots: [{ id: "s1" }] });
    await createCaller(makeCtx()).setHumanRating({
      projectId: "proj_h",
      shotId: "s1",
      rating: 3,
    });
    let row = await productionRepository.getForUser("user-a", "proj_h");
    /* SAFETY: 类型断言已复核 */
    expect(shotRows(row)[0]?.["humanRating"]).toBe(3);
    await createCaller(makeCtx()).setHumanRating({
      projectId: "proj_h",
      shotId: "s1",
      rating: null,
    });
    row = await productionRepository.getForUser("user-a", "proj_h");
    /* SAFETY: 类型断言已复核 */
    expect(shotRows(row)[0]?.["humanRating"]).toBeNull();
    await expect(
      createCaller(makeCtx()).setHumanRating({
        projectId: "proj_h",
        shotId: "missing",
        rating: 2,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("setScriptHumanVerdict → 写 scriptReview.humanVerdict（digest = 当前剧本指纹）", async () => {
    await seedProduction("proj_h", { scriptMarkdown: "# 剧本" });
    const res = await createCaller(makeCtx()).setScriptHumanVerdict({
      projectId: "proj_h",
      pass: true,
      note: "可以",
    });
    expect(res.humanVerdict).toMatchObject({
      pass: true,
      digest: scriptDigestOf("# 剧本"),
    });
    const row = await productionRepository.getForUser("user-a", "proj_h");
    const state = normalizeScriptReviewState(row?.scriptReview);
    expect(state.humanVerdict).toMatchObject({
      pass: true,
      digest: scriptDigestOf("# 剧本"),
    });
  });

  it("reviewCalibration → 只读聚合「AI 视觉判定 × 人评分」", async () => {
    await seedProduction("proj_h", {
      shots: [
        {
          id: "a",
          imageUrl: "/a.png",
          humanRating: 4,
          imageReview: {
            pass: true,
            issues: [],
            suggestion: "",
            scoredAt: "t",
            scores: {
              promptAlignment: { score: 4, note: "" },
              characterConsistency: { score: 3, note: "" },
            },
          },
        },
        { id: "b", imageUrl: "/b.png" }, // 没人评分也没判定 → 不进样本
      ],
    });
    const report = await createCaller(makeCtx()).reviewCalibration({
      projectId: "proj_h",
    });
    expect(report.samples).toBe(1);
    expect(report.decisionAgreement).toBe(1);
    expect(report.perDimension.map((d) => d.key)).toEqual([
      "characterConsistency",
      "promptAlignment",
    ]);
  });
});

describe("run.autoselectShot（FR-QA-04④ · #2612）", () => {
  it("候选数量越界（<2 / >4）被入参判据拦下", async () => {
    await expect(
      createCaller(makeCtx()).autoselectShot({
        projectId: "proj_1",
        shotId: "shot-1",
        taskIds: ["task-1"],
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      createCaller(makeCtx()).autoselectShot({
        projectId: "proj_1",
        shotId: "shot-1",
        taskIds: ["a", "b", "c", "d", "e"],
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("合法候选透传评审编排，返回赢家与候选分数", async () => {
    const res = await createCaller(makeCtx()).autoselectShot({
      projectId: "proj_1",
      shotId: "shot-1",
      taskIds: ["task-1", "task-2"],
    });
    expect(res.winnerTaskId).toBe("task-w");
    expect(res.winnerImageUrl).toBe("/generated/task-w/1.png");
  });
});
describe("run 控制路由原子合并（#3960）", () => {
  const engineProgress = normalizeProductionRun({
    stage: "shots" as const,
    log: [
      {
        ts: "2026-01-01T00:00:00.000Z",
        kind: "render_images",
        ok: true,
        detail: "逐镜生图：1 成功",
      },
    ],
    processedShotRev: { s1: 2 },
    reviewedShotRev: { s1: 1 },
    repromptedShotIds: [],
    unreviewedShotIds: [],
    reviewAttempts: { s1: 1 },
    scriptReviewDigest: "abcd1234",
    scriptReviewAttempts: 1,
    scriptRevisionPending: false,
    storyboardScriptDigest: "ef005678",
    filmStartedAt: "2026-01-01T00:00:01.000Z",
    currentStep: null,
    liveActivity: null,
    source: null,
  });

  async function seedRunWithProgress(
    id: string,
    status: "running" | "awaiting_approval" | "paused",
  ) {
    await seedProduction(id, {
      scriptMarkdown: "# 剧本",
      characters: [{ id: "c1" }],
      shots: [{ id: "s1" }],
    });
    await productionRepository.updateRun("user-a", id, {
      ...engineProgress,
      status,
      approvalMode: "stage",
      goal: "old-goal",
      awaitingStage: status === "awaiting_approval" ? "shots" : null,
      imageWorkflowId: TEST_IMAGE_WORKFLOW_ID,
      videoWorkflowId: TEST_VIDEO_WORKFLOW_ID,
      videoFilmId: "",
      videoStartedAt: "",
      videoDoneAt: "",
      videoShotRev: {},
      autoReview: false,
      error: status === "running" ? "old-err" : null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
  }

  it("pause 在并发推进下保留引擎进度字段", async () => {
    await seedRunWithProgress("proj_p", "running");
    const res = await createCaller(makeCtx()).pause({ projectId: "proj_p" });
    expect(res.run.status).toBe("paused");
    expect(res.run.stage).toBe("shots");
    expect(res.run.log).toHaveLength(1);
    expect(res.run.processedShotRev).toEqual({ s1: 2 });
    expect(res.run.reviewedShotRev).toEqual({ s1: 1 });
    expect(res.run.reviewAttempts).toEqual({ s1: 1 });
    expect(res.run.scriptReviewDigest).toBe("abcd1234");
    expect(res.run.storyboardScriptDigest).toBe("ef005678");
    expect(res.run.filmStartedAt).toBe("2026-01-01T00:00:01.000Z");
    const row = await productionRepository.getForUser("user-a", "proj_p");
    expect(asRecord(row?.run)?.["status"]).toBe("paused");
    expect(asRecord(row?.run)?.["stage"]).toBe("shots");
  });

  it("start 保留引擎进度字段并更新控制参数", async () => {
    await seedRunWithProgress("proj_s", "paused");
    const res = await createCaller(makeCtx()).start({
      projectId: "proj_s",
      goal: "new-goal",
      imageWorkflowId: TEST_IMAGE_WORKFLOW_ID_ALT,
      autoReview: true,
    });
    expect(res.run.status).toBe("running");
    expect(res.run.goal).toBe("new-goal");
    expect(res.run.imageWorkflowId).toBe(TEST_IMAGE_WORKFLOW_ID_ALT);
    expect(res.run.autoReview).toBe(true);
    expect(res.run.error).toBeNull();
    expect(res.run.stage).toBe("shots");
    expect(res.run.log).toHaveLength(1);
    expect(res.run.processedShotRev).toEqual({ s1: 2 });
    expect(res.run.filmStartedAt).toBe("2026-01-01T00:00:01.000Z");
  });

  it("approve 保留进度字段并清 awaitingStage", async () => {
    await seedRunWithProgress("proj_a", "awaiting_approval");
    const res = await createCaller(makeCtx()).approve({ projectId: "proj_a" });
    expect(res.run.status).toBe("running");
    expect(res.run.awaitingStage).toBeNull();
    expect(res.run.stage).toBe("shots");
    expect(res.run.log).toHaveLength(1);
    expect(res.run.storyboardScriptDigest).toBe("ef005678");
  });

  it("cancel 保留进度字段且对 done/failed/cancelled 幂等", async () => {
    await seedRunWithProgress("proj_c", "running");
    const cancelled = await createCaller(makeCtx()).cancel({ projectId: "proj_c" });
    expect(cancelled.run.status).toBe("cancelled");
    expect(cancelled.run.awaitingStage).toBeNull();
    expect(cancelled.run.log).toHaveLength(1);
    expect(cancelled.run.processedShotRev).toEqual({ s1: 2 });

    await productionRepository.updateRun("user-a", "proj_c", {
      ...cancelled.run,
      status: "done",
    });
    const again = await createCaller(makeCtx()).cancel({ projectId: "proj_c" });
    expect(again.run.status).toBe("done");
    expect(again.action).toEqual({ kind: "idle" });
  });
});

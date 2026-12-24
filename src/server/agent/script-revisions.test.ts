/* sequential-await: 三次落库须按时间顺序发生以验证只保留最近两版 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));

import { productionRepository } from "~/lib/core/repository-production";
import { scriptRevisionRepository } from "~/lib/core/repository-script-revision";
import { normalizeScriptReviewState } from "~/lib/production/review-types";
import { normalizeProductionRun } from "~/lib/production/run-types";
import { SCRIPT_REVISION_LIMIT_ENV } from "~/lib/production/script-revision";
import { listScriptRevisions, restoreScriptRevision } from "~/server/agent/script-revisions";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_rev";

const verdict = {
  pass: false,
  issues: ["高潮缺失"],
  scoredAt: "2026-01-01T00:00:00.000Z",
  suggestion: "补一场对峙",
};
const humanVerdict = { pass: true, at: "2026-01-01T01:00:00.000Z", note: "可发" };

async function seed(markdown: string, scriptReview?: unknown) {
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "夜班车",
    scriptMarkdown: markdown,
    ...(scriptReview === undefined ? {} : { scriptReview }),
  });
}

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: USER, email: "a@test.dev" });
});

describe("listScriptRevisions", () => {
  it("旧 JSON 留档一次性迁入独立表并幂等，原 scriptReview 其余字段保留", async () => {
    await seed("当前剧本", {
      review: verdict,
      history: [verdict],
      humanVerdict,
      revisions: [
        { at: "2026-01-01T02:00:00.000Z", markdown: "旧版一" },
        { at: "2026-01-01T00:00:00.000Z", markdown: "旧版二" },
      ],
    });

    const first = await listScriptRevisions(USER, PROJ);
    expect(first.versions).toHaveLength(2);
    expect(first.versions.every((v) => v.reason === "legacy")).toBe(true);
    expect(new Set(first.versions.map((v) => v.markdown))).toEqual(new Set(["旧版一", "旧版二"]));
    const row = await productionRepository.getForUser(USER, PROJ);
    const state = normalizeScriptReviewState(row?.scriptReview);
    expect(state.revisions).toEqual([]);
    expect(state.review?.issues).toEqual(["高潮缺失"]);
    expect(state.humanVerdict?.pass).toBe(true);

    const second = await listScriptRevisions(USER, PROJ);
    expect(second.versions).toHaveLength(2);
  });

  it("上限可配（环境变量）：只保留最近 N 版", async () => {
    await seed("当前剧本");
    const previous = process.env[SCRIPT_REVISION_LIMIT_ENV];
    process.env[SCRIPT_REVISION_LIMIT_ENV] = "2";
    try {
      for (const markdown of ["v1", "v2", "v3"]) {
        await scriptRevisionRepository.snapshot({
          projectId: PROJ,
          userId: USER,
          reason: "ai-revise",
          markdown,
          reviewSnapshot: {},
        });
      }
      const result = await listScriptRevisions(USER, PROJ);
      expect(result.versions).toHaveLength(2);
      expect(new Set(result.versions.map((v) => v.markdown))).toEqual(new Set(["v2", "v3"]));
    } finally {
      if (previous === undefined) {
        Reflect.deleteProperty(process.env, SCRIPT_REVISION_LIMIT_ENV);
      } else {
        process.env[SCRIPT_REVISION_LIMIT_ENV] = previous;
      }
    }
  });

  it("无生产数据行 → 可行动 NOT_FOUND", async () => {
    await expect(listScriptRevisions(USER, "proj_none")).rejects.toThrow(/还没有生产数据/);
  });
});

describe("restoreScriptRevision", () => {
  it("回退到旧版：写回旧剧本、作废评审与人工裁决、留一版可撤销", async () => {
    await seed("当前新版", {
      review: verdict,
      history: [verdict],
      humanVerdict,
      revisions: [{ at: "2026-01-01T02:00:00.000Z", markdown: "更早的旧版" }],
    });
    const row = await productionRepository.getForUser(USER, PROJ);
    const run = normalizeProductionRun(row?.run);
    await productionRepository.updateRun(USER, PROJ, {
      ...run,
      scriptReviewDigest: "digest-old",
      scriptRevisionPending: true,
    });

    const listed = await listScriptRevisions(USER, PROJ);
    const target = listed.versions.find((v) => v.markdown === "更早的旧版");
    expect(target).toBeTruthy();
    const outcome = await restoreScriptRevision(USER, PROJ, target?.id ?? "");
    expect(outcome.markdown).toBe("更早的旧版");
    expect(outcome.restoredId).toBe(target?.id);
    expect(outcome.undoRevisionId).toBeTruthy();

    const restoredRow = await productionRepository.getForUser(USER, PROJ);
    expect(restoredRow?.scriptMarkdown).toBe("更早的旧版");
    const state = normalizeScriptReviewState(restoredRow?.scriptReview);
    expect(state.review).toBeNull();
    expect(state.history).toEqual([]);
    expect(state.humanVerdict).toBeNull();
    expect(state.invalidatedAt).toBeTruthy();
    const restoredRun = normalizeProductionRun(restoredRow?.run);
    expect(restoredRun.scriptReviewDigest).toBe("");
    expect(restoredRun.scriptRevisionPending).toBe(false);

    const after = await listScriptRevisions(USER, PROJ);
    const undo = after.versions.find((v) => v.id === outcome.undoRevisionId);
    expect(undo?.reason).toBe("restore");
    expect(undo?.markdown).toBe("当前新版");

    const undone = await restoreScriptRevision(USER, PROJ, outcome.undoRevisionId ?? "");
    expect(undone.markdown).toBe("当前新版");
    const finalRow = await productionRepository.getForUser(USER, PROJ);
    expect(finalRow?.scriptMarkdown).toBe("当前新版");
  });

  it("选中版本与当前内容一致 → 不留档、返回 undoRevisionId=null", async () => {
    await seed("同一份", {
      review: verdict,
      revisions: [{ at: "2026-01-01T02:00:00.000Z", markdown: "同一份" }],
    });
    const listed = await listScriptRevisions(USER, PROJ);
    const outcome = await restoreScriptRevision(USER, PROJ, listed.versions[0]?.id ?? "");
    expect(outcome.undoRevisionId).toBeNull();
    expect(outcome.markdown).toBe("同一份");
    const after = await listScriptRevisions(USER, PROJ);
    expect(after.versions).toHaveLength(1);
  });

  it("找不到版本 → NOT_FOUND", async () => {
    await seed("当前");
    await expect(restoreScriptRevision(USER, PROJ, "rev_missing")).rejects.toThrow(
      /找不到要回退的剧本版本/,
    );
  });
});

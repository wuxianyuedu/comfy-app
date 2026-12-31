// run 花费上限停点引擎集成测试（从 run-engine.test.ts 拆出，守住文件行数棘轮）。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeLLM, completeLLMStructured, getLLMConfig } = vi.hoisted(() => ({
  completeLLM: vi.fn((_cfg: unknown, _msgs: unknown): string => "# 剧本"),
  completeLLMStructured: vi.fn<(cfg: unknown, msgs: unknown, schema: unknown) => Promise<unknown>>(
    () => Promise.resolve([]),
  ),
  getLLMConfig: vi.fn(() => ({})),
}));
vi.mock("~/lib/llm/server", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory65(
    getLLMConfig,
    completeLLM,
    completeLLMStructured,
  ),
);
vi.mock("~/lib/llm/prompts", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory15(),
);
// oxfmt-ignore
const synthesizeFirstFrame = vi.hoisted(() => vi.fn((_opts: unknown) => Promise.resolve({ imageUrl: "/api/generated/shot.png", taskId: "task-mock-1" })));
vi.mock("~/lib/comfyui/firstframe", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory12(synthesizeFirstFrame),
);
vi.mock("~/server/film/preview", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory11(),
);
vi.mock("~/server/film/orchestrator", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory22(),
);
vi.mock("~/server/agent/review", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory50(),
);
vi.mock("~/server/db", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory03(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);

import { productionRepository } from "~/lib/core/repository-production";
import { runControlDecision } from "~/lib/production/run-control";
import { createRunSpend } from "~/lib/production/run-spend";
import { normalizeProductionRun, type ProductionRun } from "~/lib/production/run-types";
import { advanceRunLoop, resetRunLoopGuardsForTest } from "~/server/agent/run-engine";
import { getTestDb, seedTask, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_run_budget";

async function seedRun(run: Partial<ProductionRun>): Promise<void> {
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "T",
    type: "short_video",
    tone: "",
    logline: "",
    scriptMarkdown: "# 剧本",
    scenes: [],
    characters: [{ id: "c1" }],
    shots: [{ id: "a", index: 0, prompt: "p", rev: 0, characterIds: ["c1"], duration: 3 }],
    progress: { stage: "script", rendered: true },
  });
  const row = await productionRepository.getForUser(USER, PROJ);
  const base = normalizeProductionRun(row?.run);
  await productionRepository.updateRun(USER, PROJ, { ...base, ...run });
}

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  resetRunLoopGuardsForTest();
  seedUser(tdb, { id: USER, email: "a@test.dev" });
});

describe("run 花费上限停点", () => {
  it("上限 100、每动作实际 30 → 第 4 个动作前落 awaiting_approval；追加预算后继续到完成", async () => {
    const startedAt = "2026-01-01T00:00:00.000Z";
    for (const id of ["cost-1", "cost-2", "cost-3"]) {
      seedTask(tdb, {
        id,
        userId: USER,
        projectId: PROJ,
        status: "SUCCEEDED",
        createdAt: new Date("2026-01-01T00:00:01.000Z"),
        claimedAt: new Date("2026-01-01T00:00:10.000Z"),
        finishedAt: new Date("2026-01-01T00:00:40.000Z"),
      });
    }
    const spend = {
      ...createRunSpend({ cap: 100, startedAt, unit: "gpuSeconds" }),
      actualCost: 0,
      paidActions: 3,
    };
    await seedRun({
      status: "running",
      approvalMode: "auto",
      imageWorkflowId: "wf-img",
      characterRefsDone: true,
      characterThreeViewsDone: true,
      spend,
    });

    await advanceRunLoop(USER, PROJ);
    expect(synthesizeFirstFrame).not.toHaveBeenCalled();
    const row = await productionRepository.getForUser(USER, PROJ);
    const blocked = normalizeProductionRun(row?.run);
    expect(blocked.status).toBe("awaiting_approval");
    expect(blocked.awaitingReason).toContain("预计超出花费上限");
    expect(blocked.spend.actualCost).toBe(90);

    const raised = runControlDecision("approve", blocked, { appendBudget: 30 });
    if (raised.noop) {
      throw new Error("预算停点 approve 不应 noop");
    }
    await productionRepository.updateRun(USER, PROJ, raised.next);
    await advanceRunLoop(USER, PROJ);

    expect(synthesizeFirstFrame).toHaveBeenCalledTimes(1);
    const after = await productionRepository.getForUser(USER, PROJ);
    const done = normalizeProductionRun(after?.run);
    expect(done.status).toBe("done");
    expect(done.spend.cap).toBe(130);
  });
});

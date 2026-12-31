// FR-TM-07 夜间批量执行窗口停点：窗口外停在下一个付费动作前，窗口内放行。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeLLM, completeLLMStructured, getLLMConfig } = vi.hoisted(() => ({
  completeLLM: vi.fn((_cfg: unknown, _msgs: unknown): string => "# 剧本"),
  completeLLMStructured: vi.fn<(cfg: unknown, msgs: unknown, schema: unknown) => Promise<unknown>>(
    (_cfg, _msgs, _schema) => Promise.resolve([]),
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
vi.mock("~/lib/comfyui/firstframe", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory52(),
);
vi.mock("~/server/film/preview", () => ({ generateShotPreview: vi.fn() }));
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
import { normalizeProductionRun, type ProductionRun } from "~/lib/production/run-types";
import { advanceRunLoop, resetRunLoopGuardsForTest } from "~/server/agent/run-engine";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_run_window";

function hhmm(minutes: number): string {
  const normalized = ((minutes % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function closedWindowNow(): { days: Array<number>; end: string; start: string } {
  const now = new Date();
  const minute = now.getHours() * 60 + now.getMinutes();
  return { days: [], end: hhmm(minute + 120), start: hhmm(minute + 60) };
}

async function seedRun(run: Partial<ProductionRun>): Promise<void> {
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "T",
    type: "short_video",
    tone: "",
    logline: "",
    scriptMarkdown: "",
    scenes: [],
    characters: [],
    shots: [],
    progress: { stage: "script", rendered: false },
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

describe("run 执行窗口停点", () => {
  it("窗口外停在付费动作前（awaiting_approval）；窗口内 approve 后放行", async () => {
    await seedRun({
      approvalMode: "stage",
      executionWindow: closedWindowNow(),
      status: "running",
    });

    await advanceRunLoop(USER, PROJ);
    expect(completeLLM).not.toHaveBeenCalled();
    const blockedRow = await productionRepository.getForUser(USER, PROJ);
    const blocked = normalizeProductionRun(blockedRow?.run);
    expect(blocked.status).toBe("awaiting_approval");
    expect(blocked.awaitingStage).toBe("script");
    expect(blocked.awaitingReason).toContain("执行窗口外");

    const approved = runControlDecision("approve", blocked);
    if (approved.noop) {
      throw new Error("窗口停点 approve 不应 noop");
    }
    await productionRepository.updateRun(USER, PROJ, {
      ...approved.next,
      executionWindow: { days: [], end: "00:00", start: "00:00" },
    });
    resetRunLoopGuardsForTest();
    await advanceRunLoop(USER, PROJ);

    expect(completeLLM).toHaveBeenCalledTimes(1);
    const afterRow = await productionRepository.getForUser(USER, PROJ);
    const after = normalizeProductionRun(afterRow?.run);
    expect(after.status).toBe("awaiting_approval");
    expect(after.awaitingReason).toBe("");
  });
});

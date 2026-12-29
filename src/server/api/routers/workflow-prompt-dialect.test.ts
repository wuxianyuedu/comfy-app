import type * as LoggerModule from "~/lib/core/logger";
import type * as EnvfileModule from "~/lib/envfile";

import type * as AppSettingsModule from "~/lib/app-settings/app-settings.server";
import type * as ImportSourceModule from "~/lib/comfyui/import-source";
import type * as RawModule from "~/lib/comfyui/raw";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));
vi.mock("~/lib/core/logger", async (importOriginal) => ({
  ...(await importOriginal<typeof LoggerModule>()),
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("~/lib/envfile", async (importOriginal) => ({
  ...(await importOriginal<typeof EnvfileModule>()),
  readEnvVar: vi.fn(() => null),
}));
vi.mock("~/lib/app-settings/app-settings.server", async (importOriginal) => {
  const mod = await importOriginal<typeof AppSettingsModule>();
  return {
    ...mod,
    getSettingsSync: vi.fn(() => ({
      ...mod.getSettingsSync(),
      comfyuiPath: "",
    })),
    deriveComfyuiWorkflowsDir: vi.fn(() => null),
  };
});
vi.mock("~/lib/comfyui/import-source", async (importOriginal) => ({
  ...(await importOriginal<typeof ImportSourceModule>()),
  importFromLocalPath: vi.fn(),
  reimportFromSource: vi.fn(),
}));
vi.mock("~/lib/comfyui/raw", async (importOriginal) => ({
  ...(await importOriginal<typeof RawModule>()),
  fetchObjectInfo: vi.fn(() => null),
}));

import { createCallerFactory } from "~/server/api/trpc";
import { workflowRouter } from "~/server/api/routers/workflow";
import { getTestDb, seedUser, seedWorkflowTemplate } from "../../../../tests/helpers/test-db";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(workflowRouter);
const tdb = getTestDb();
const BUILTIN_WORKFLOW_ID = "nm5ni3vap18nn4kmq4rc2chc";

function withoutBuiltin<T extends { id: string }>(rows: Array<T>): Array<T> {
  return rows.filter((row) => row.id !== BUILTIN_WORKFLOW_ID);
}

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
});

describe("workflow.promptDialect", () => {
  it("promptDialect 可声明 / 清除，并在 workflow.list 下发", async () => {
    seedWorkflowTemplate(tdb, {
      id: "wf-dialect",
      userId: "user-a",
      name: "Dialect",
      taskType: "T2I",
    });
    const updated = await createCaller(makeCtx()).update({
      id: "wf-dialect",
      promptDialect: "tag",
    });
    expect(updated.template.promptDialect).toBe("tag");
    const row = tdb.$tables.workflowTemplates.find((r) => r["id"] === "wf-dialect")!;
    expect(row["promptDialect"]).toBe("tag");
    const list = await createCaller(makeCtx()).list();
    expect(withoutBuiltin(list.workflows).find((w) => w.id === "wf-dialect")?.promptDialect).toBe(
      "tag",
    );
    const cleared = await createCaller(makeCtx()).update({
      id: "wf-dialect",
      promptDialect: null,
    });
    expect(cleared.template.promptDialect).toBeNull();
  });
});

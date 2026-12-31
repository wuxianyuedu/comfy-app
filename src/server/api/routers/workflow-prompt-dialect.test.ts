import type * as AppSettingsModule from "~/lib/app-settings/app-settings.server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/lib/core/logger", async (importOriginal) =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory06(importOriginal),
);
vi.mock("~/lib/envfile", async (importOriginal) =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory35(importOriginal),
);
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
vi.mock("~/lib/comfyui/import-source", async (importOriginal) =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory57(importOriginal),
);
vi.mock("~/lib/comfyui/raw", async (importOriginal) =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory58(importOriginal),
);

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

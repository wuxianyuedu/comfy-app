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
    getSettingsSync: vi.fn(() => ({ ...mod.getSettingsSync(), comfyuiPath: "" })),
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

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
});

describe("workflow.setNoteTranslation", () => {
  it("写入说明翻译后可读回", async () => {
    seedWorkflowTemplate(tdb, { id: "wf-note-tr", userId: "user-a", name: "note-tr" });
    const caller = createCaller(makeCtx());
    const res = await caller.setNoteTranslation({
      id: "wf-note-tr",
      model: "gpt-test",
      provider: "local",
      sourceText: "hello",
      translatedText: "你好",
    });
    expect(Object.values(res.noteTranslations)[0]?.text).toBe("你好");
  });
});

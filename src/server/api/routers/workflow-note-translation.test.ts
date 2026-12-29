import type * as AppSettingsModule from "~/lib/app-settings/app-settings.server";
import type * as EnvfileModule from "~/lib/envfile";
import type * as ImportSourceModule from "~/lib/comfyui/import-source";
import type * as LoggerModule from "~/lib/core/logger";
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
    getSettingsSync: vi.fn(() => ({ ...mod.getSettingsSync(), comfyuiPath: "" })),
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

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
});

describe("workflow.setNoteTranslation", () => {
  it("写入说明翻译后可读回", async () => {
    seedWorkflowTemplate(tdb, { id: "wf-note-tr", userId: "user-a", name: "note-tr" });
    const caller = createCaller(makeCtx("user-a"));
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

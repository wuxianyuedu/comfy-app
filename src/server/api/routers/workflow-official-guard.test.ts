/**
 * 官方工作流固件的写闸门（#5869）：固件身份的 official 行在正式包只读，
 * 服务端大声拒绝 —— 不能只靠 UI 用 NODE_ENV 藏按钮（直接调 tRPC 会绕过）。
 * mock isDevCheckout 切形态、mock 固件判定钉「这是固件行」，真 router + 内存库。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as DevCheckoutModule from "~/lib/shell/dev-checkout.server";
import type * as StoreModule from "~/lib/workflow/builtin-workflows/store.server";
import type * as EnvfileModule from "~/lib/envfile";
import type * as AppSettingsModule from "~/lib/app-settings/app-settings.server";

const devState = vi.hoisted(() => ({ dev: false }));

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => Promise.resolve(null)) } },
}));
vi.mock("~/lib/core/logger", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("~/lib/envfile", async (importOriginal) => {
  const mod = await importOriginal<typeof EnvfileModule>();
  return { ...mod, readEnvVar: vi.fn(() => null) };
});
vi.mock("~/lib/app-settings/app-settings.server", async (importOriginal) => {
  const mod = await importOriginal<typeof AppSettingsModule>();
  return { ...mod, getSettingsSync: vi.fn(() => ({ comfyuiPath: "" })) };
});
vi.mock("~/lib/shell/dev-checkout.server", async (importOriginal) => {
  const mod = await importOriginal<typeof DevCheckoutModule>();
  return { ...mod, isDevCheckout: () => devState.dev };
});
vi.mock("~/lib/workflow/builtin-workflows/store.server", async (importOriginal) => {
  const mod = await importOriginal<typeof StoreModule>();
  return {
    ...mod,
    isOfficialFirmwareId: vi.fn(() => Promise.resolve(true)),
    saveBuiltinWorkflow: vi.fn(() =>
      Promise.resolve({ saved: true, key: "fixture", relPath: "fixture.json" }),
    ),
  };
});

import { createCallerFactory } from "~/server/api/trpc";
import { workflowRouter } from "~/server/api/routers/workflow";
import { saveBuiltinWorkflow } from "~/lib/workflow/builtin-workflows/store.server";
import { workflowTemplateRepository } from "~/lib/core/repository";
import { getTestDb, seedUser, seedWorkflowTemplate } from "../../../../tests/helpers/test-db";
import { errorEnvelope, makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(workflowRouter);
const tdb = getTestDb();
const USER = "user-a";

beforeEach(() => {
  tdb.$reset();
  devState.dev = false;
  vi.clearAllMocks();
  seedUser(tdb, { id: USER, email: "a@test.dev" });
});

function seedOfficialRow(): string {
  const id = "wf-official-firmware";
  seedWorkflowTemplate(tdb, {
    id,
    userId: USER,
    name: "官方固件工作流",
    origin: "official",
    taskType: "T2I",
    modes: '["T2I"]',
    rawJson: { nodes: [{ id: "1", type: "KSampler" }] },
    paramMap: { "source.mode:T2I": { prompt: "1:prompt" } },
  });
  return id;
}

describe("官方固件行的写闸门（#5869）", () => {
  it("正式包：update / delete / updateFromJson 全部 PRECONDITION_FAILED，且固件写回零调用", async () => {
    const id = seedOfficialRow();
    const caller = createCaller(makeCtx());
    expect(
      await errorEnvelope(
        caller.update({ id, paramMap: { "source.mode:T2I": { prompt: "2:1" } } }),
      ),
    ).toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(await errorEnvelope(caller.delete({ id }))).toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect(
      await errorEnvelope(
        caller.updateFromJson({ id, raw: { nodes: [{ id: 1, type: "KSampler" }] } }),
      ),
    ).toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(saveBuiltinWorkflow).not.toHaveBeenCalled();
    /* 拒绝发生在副作用之前：库里那行还在、没被删也没被改。 */
    const after = await workflowTemplateRepository.findByIdForUser(USER, id);
    expect(after?.name).toBe("官方固件工作流");
  });

  it("正式包：convertToOfficial 大声拒绝（不能靠 UI 藏按钮）", async () => {
    const caller = createCaller(makeCtx());
    expect(await errorEnvelope(caller.convertToOfficial({ id: "no-such" }))).toMatchObject({
      code: "PRECONDITION_FAILED",
    });
  });

  it("开发检出：update 放行且写回固件", async () => {
    devState.dev = true;
    const id = seedOfficialRow();
    const caller = createCaller(makeCtx());
    const res = await caller.update({
      id,
      paramMap: { "source.mode:T2I": { prompt: "2:1" } },
    });
    expect(res.template.id).toBe(id);
    expect(saveBuiltinWorkflow).toHaveBeenCalledTimes(1);
  });

  it("开发检出：未封装的磁盘行存为官方版 → 就地拒绝且零 DB 副作用（#6298 原子性）", async () => {
    devState.dev = true;
    const localId = "wf-local-unencapsulated";
    seedWorkflowTemplate(tdb, {
      id: localId,
      userId: USER,
      name: "未封装磁盘流",
      origin: "cloud",
      taskType: "T2I",
      modes: "[]",
      rawJson: { nodes: [{ id: "1", type: "KSampler" }] },
      paramMap: null,
      workflowIO: null,
      sourcePath: "G:/ComfyUI/user/default/workflows/未封装磁盘流.json",
    });
    const caller = createCaller(makeCtx());
    const env = await errorEnvelope(caller.convertToOfficial({ id: localId }));
    expect(env).toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(env.message).toContain("尚未封装完整");
    // 预检发生在写库之前：既没写固件，也没建官方行（不留「DB 有官方行、版本库无固件」半态）。
    expect(saveBuiltinWorkflow).not.toHaveBeenCalled();
    const twin = await workflowTemplateRepository.findOnlineTwinForUser(
      USER,
      "未封装磁盘流",
      "official",
    );
    expect(twin).toBeNull();
    // 本地源行原样保留。
    const kept = await workflowTemplateRepository.findByIdForUser(USER, localId);
    expect(kept?.sourcePath).not.toBeNull();
  });
});

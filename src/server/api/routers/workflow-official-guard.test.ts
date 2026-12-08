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

  it("开发检出：固件写回失败 → 回滚 copy 的 DB 副作用，不留孤儿官方行（#6298 原子性）", async () => {
    devState.dev = true;
    const localId = "wf-local-atomic";
    seedWorkflowTemplate(tdb, {
      id: localId,
      userId: USER,
      name: "原子性磁盘流",
      origin: "cloud",
      taskType: "T2I",
      modes: '["T2I"]',
      rawJson: { nodes: [{ id: "1", type: "KSampler" }] },
      paramMap: { "source.mode:T2I": { prompt: "1:1" } },
      workflowIO: { prompt: { defaultValue: "hi" } },
      sourcePath: "G:/ComfyUI/user/default/workflows/原子性磁盘流.json",
    });
    // 模拟固件写回判红（未封装 / #5148 修复丢失等）—— 真实校验在 saveBuiltinWorkflow 内，
    // 这里打桩抛错，验 convertToOfficial 是否把上一步 copy 落的官方行回滚掉。
    vi.mocked(saveBuiltinWorkflow).mockRejectedValueOnce(
      new Error("工作流固件不一致，拒绝写回：workflowIO 为空"),
    );
    const caller = createCaller(makeCtx());
    await expect(caller.convertToOfficial({ id: localId })).rejects.toThrow(/拒绝写回/);
    // 原子性：新建的官方行已被回滚删除，不留「DB 有官方行、版本库无固件」半态。
    const twin = await workflowTemplateRepository.findOnlineTwinForUser(
      USER,
      "原子性磁盘流",
      "official",
    );
    expect(twin).toBeNull();
    // 本地源行原样保留。
    expect(await workflowTemplateRepository.findByIdForUser(USER, localId)).not.toBeNull();
  });
});

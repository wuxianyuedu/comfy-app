/**
 * llm.router 的闸门用例（体检清单 ⑨ 第二刀）：router 层 zod 闸此前没有执行者。地址闸只许 http/https，非法
 * `baseUrl` 必须在 `upsertSingleton` 前挡下（SSRF 入口）；枚举闸静默回退比报错更坏；`extraModels` 缺省须 `undefined`
 * 透传，折成空数组 = 清空远端模型（ISSUE #2592）。mock：内存库/真 LLM/本机覆盖文件，spy 保真实现。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RemoteModelAdaptersDoc } from "~/lib/workshop/remote-model-adapter";

const { llmServer, contracts, defaults, workshopLlm, shell, apiChannel, presets } = vi.hoisted(
  () => ({
    llmServer: {
      getConfigForClient: vi.fn(() => ({
        provider: "remote",
        hasApiKey: true,
      })),
      /* 对话测试（#4080）的按名解析：只认远端演示名，其余回 null（路由据此判 NOT_FOUND）。
       * 同步实现直接返回值即可（路由侧会 await）。 */
      resolveRemoteModelConnection: vi.fn(
        (
          name: string,
        ): {
          apiKey: string;
          baseUrl: string;
          capabilities?: ReadonlyArray<string>;
          name: string;
        } | null => {
          if (name === "remote-model") {
            return { name, baseUrl: "https://remote.example/v1", apiKey: "remote-key" };
          }
          return null;
        },
      ),
    },
    workshopLlm: {
      getWorkshopLLMConfig: vi.fn(() => ({
        apiKey: "local-key",
        baseUrl: "http://127.0.0.1:11434",
        maxTokens: 2048,
        model: "configured-default",
        temperature: 0.7,
      })),
      completeWorkshopLLMWithUsage: vi.fn(
        (_cfg: unknown, _messages: unknown, _signal?: AbortSignal) => ({
          firstTokenMs: null,
          reply: "pong",
          totalMs: 12,
          usage: { completionTokens: 2, promptTokens: 3, totalTokens: 5 },
        }),
      ),
    },
    contracts: {
      loadModeContractLayers: vi.fn(() => ({
        configured: [{ mode: "TXT2IMG" }],
        override: [],
        contracts: [{ mode: "TXT2IMG" }],
      })),
      saveModeContracts: vi.fn((c: unknown) => c),
      saveModeContractDefaults: vi.fn((c: Array<{ mode: string }>) => ({
        contracts: c,
        file: "mode-contract-defaults.json",
        relPath: "src/lib/workshop/mode-contract-defaults.json",
      })),
      resetModeContractOverride: vi.fn(() => ({
        contracts: [],
        effective: { mode: "TXT2IMG", inputs: ["prompt"] },
      })),
    },
    defaults: {
      /* 生效档缺省直通 DB 存档（合并逻辑的单元测试在 model-adapter-defaults.server.test.ts）。 */
      effectiveModelAdaptersDoc: vi.fn((_name: string, dbDoc: RemoteModelAdaptersDoc) => dbDoc),
      /* 概览走预读基线 + 纯合并；测试里默认基线为空，DB 存档原样透传。 */
      readModelAdapterDefaultDocs: vi.fn(() => Promise.resolve({})),
      mergeModelAdapterDefaultDocs: vi.fn((_name: string, dbDoc: RemoteModelAdaptersDoc) => dbDoc),
      saveModelAdaptersAsOfficial: vi.fn((_name: string, doc: RemoteModelAdaptersDoc) =>
        Promise.resolve({
          doc,
          file: "src/lib/workshop/model-adapter-defaults.json",
          relPath: "src/lib/workshop/model-adapter-defaults.json",
        }),
      ),
    },
    shell: {
      isDevCheckout: vi.fn(() => true),
    },

    /* 预置供应商基线的读写（ISSUE #5880）：真读写盘的那一层在
     * `builtin-providers-presets.server.test.ts` 里判，这里只判路由自己的闸。 */
    presets: {
      readBuiltinProviders: vi.fn(),
      /* 返回带上收到的入参（`provider`）：用例据此断言「路由到底交给了写盘
       * 那一层什么」，而不是从 mock 调用记录里再推一次形状。 */
      saveBuiltinProviderPreset: vi.fn((_provider: { id: string }) =>
        Promise.resolve({
          file: "src/lib/llm/builtin-providers.json",
          relPath: "src/lib/llm/builtin-providers.json",
        }),
      ),
    },
    /* #5764 的两个口（预览 / 真实测试）走同一条 api-channel.server 通道，
     * 这里只桩掉"出网"那一层：路由自己的拼装与错误分类仍按真代码跑。 */
    apiChannel: {
      previewImageRequestViaApi: vi.fn((_req: { mode: string; model: string }) =>
        Promise.resolve({
          body: { model: "gpt-x", prompt: "test" },
          durationMs: null,
          endpoint: "https://api.example/v1/images/generations",
          excerpt: null,
          ok: true,
          phase: "image",
          status: null,
        }),
      ),
      previewVideoSubmitViaApi: vi.fn((_req: { mode: string; model: string }) =>
        Promise.resolve({
          body: { model: "gpt-x", prompt: "test" },
          durationMs: null,
          endpoint: "https://api.example/v1/videos",
          excerpt: null,
          ok: true,
          phase: "video-submit",
          status: null,
        }),
      ),
      generateImageViaApi: vi.fn((_req: unknown, opts?: { debug?: (row: unknown) => void }) => {
        opts?.debug?.({
          body: { model: "gpt-x", prompt: "test" },
          endpoint: "https://api.example/v1/images/generations",
          excerpt: { data: [{ url: "https://cdn.example/a.png" }] },
          status: 200,
        });
        return Promise.resolve("https://cdn.example/a.png");
      }),
      submitVideoViaApi: vi.fn((_req: unknown, opts?: { debug?: (row: unknown) => void }) => {
        opts?.debug?.({
          body: { model: "gpt-x", prompt: "test" },
          endpoint: "https://api.example/v1/videos",
          excerpt: { id: "task-1" },
          status: 200,
        });
        return Promise.resolve({ remoteTaskId: "task-1" });
      }),
    },
  }),
);

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));
vi.mock("~/lib/core/logger", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("~/lib/llm/server", () => ({
  getConfigForClient: llmServer.getConfigForClient,
  resolveRemoteModelConnection: llmServer.resolveRemoteModelConnection,
}));
vi.mock("~/server/workshop/llm", () => ({
  getWorkshopLLMConfig: workshopLlm.getWorkshopLLMConfig,
  completeWorkshopLLMWithUsage: workshopLlm.completeWorkshopLLMWithUsage,
}));
vi.mock("~/lib/workshop/mode-contract.server", () => ({
  loadModeContractLayers: contracts.loadModeContractLayers,
  saveModeContracts: contracts.saveModeContracts,
  saveModeContractDefaults: contracts.saveModeContractDefaults,
  resetModeContractOverride: contracts.resetModeContractOverride,
}));
vi.mock("~/lib/workshop/model-adapter-defaults.server", () => ({
  effectiveModelAdaptersDoc: defaults.effectiveModelAdaptersDoc,
  readModelAdapterDefaultDocs: defaults.readModelAdapterDefaultDocs,
  mergeModelAdapterDefaultDocs: defaults.mergeModelAdapterDefaultDocs,
  saveModelAdaptersAsOfficial: defaults.saveModelAdaptersAsOfficial,
}));
vi.mock("~/lib/shell/dev-checkout.server", () => ({
  isDevCheckout: shell.isDevCheckout,
}));
vi.mock("~/lib/llm/builtin-providers-presets.server", () => ({
  readBuiltinProviders: presets.readBuiltinProviders,
  saveBuiltinProviderPreset: presets.saveBuiltinProviderPreset,
}));
vi.mock("~/lib/workshop/api-channel.server", () => ({
  generateImageViaApi: apiChannel.generateImageViaApi,
  previewImageRequestViaApi: apiChannel.previewImageRequestViaApi,
  previewVideoSubmitViaApi: apiChannel.previewVideoSubmitViaApi,
  submitVideoViaApi: apiChannel.submitVideoViaApi,
}));

import { createCallerFactory } from "~/server/api/trpc";
import { llmConfigRepository, remoteModelRepository } from "~/lib/core/repository";
import type { LlmConfig } from "~/server/db/schema";
import { llmRouter } from "~/server/api/routers/llm";
import { getTestDb, seedRemoteModel, type TestDb } from "../../../../tests/helpers/test-db";
import { makeCtx, trpcErrorCode as codeOf } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(llmRouter);
const tdb: TestDb = getTestDb();
const caller = (signal?: AbortSignal) => createCaller(makeCtx(), { signal });

/** upsertSingleton 的最小回执行：测试只消费 provider / apiKey 派生的脱敏视图与调用账。 */
const upsertedConfig = {
  id: "singleton",
  provider: "remote",
  baseUrl: "https://api.example/v1",
  model: "m1",
  extraModels: null,
  apiKey: "enc:v1:test",
  temperature: 0.7,
  temperatureByTask: null,
  maxTokens: 2048,
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
} satisfies LlmConfig;

/** 「保存为预置」写盘那一层收到的入参形状（用例断言用；守卫而不是断言）。 */
function isWrittenSeed(
  v: unknown,
): v is { id: string; models: Array<Record<string, unknown>>; name: string } {
  return (
    typeof v === "object" &&
    v !== null &&
    "id" in v &&
    typeof v.id === "string" &&
    "name" in v &&
    typeof v.name === "string" &&
    "models" in v &&
    Array.isArray(v.models)
  );
}

beforeEach(async () => {
  tdb.$reset();
  vi.clearAllMocks();
  /* 预置基线缺省给**真注册表**（补种用例要吃预置数据）；需要「一条都没有」的
   * 用例自己 `mockReturnValue(Promise.resolve([]))` 覆盖。`vi.hoisted` 里取不到
   * 外部模块，所以在这一步装 —— 不能在工厂函数里直接引真身，那会被提升成 undefined。 */
  presets.readBuiltinProviders.mockResolvedValue([
    ...(await import("~/lib/llm/builtin-providers")).BUILTIN_PROVIDERS,
  ]);
});

describe("configSave —— 写库之前的地址与枚举闸", () => {
  it("baseUrl 走非 http(s) 协议 → BAD_REQUEST，且一个字都不写库", async () => {
    const upsert = vi.spyOn(llmConfigRepository, "upsertSingleton");
    // oxlint-disable-next-line no-script-url -- 测试数据：这条 scheme 就是被测对象（清洗 / 白名单必须拒它），不是站内可点的链接
    for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "http://", "not-a-url"]) {
      // oxlint-disable-next-line no-await-in-loop -- 用例逐轮 await 以保持断言顺序与桩状态
      expect(await codeOf(caller().configSave({ baseUrl: bad }))).toBe("BAD_REQUEST");
    }
    expect(upsert).not.toHaveBeenCalled();
    upsert.mockRestore();
  });

  it("大写协议与正常回环地址放行（别把合法值误拒成「配置保存不了」）", async () => {
    const upsert = vi
      .spyOn(llmConfigRepository, "upsertSingleton")
      /* SAFETY: 类型断言已复核 */
      .mockResolvedValue(upsertedConfig);
    expect(await codeOf(caller().configSave({ baseUrl: "HTTPS://x.example" }))).toBe("OK");
    expect(await codeOf(caller().configSave({ baseUrl: "http://127.0.0.1:11434/v1" }))).toBe("OK");
    expect(upsert).toHaveBeenCalledTimes(2);
    upsert.mockRestore();
  });

  it("provider 不在枚举里 → BAD_REQUEST（旧写法会静默按 local 误路由）", async () => {
    const upsert = vi.spyOn(llmConfigRepository, "upsertSingleton");
    expect(
      await codeOf(
        caller().configSave({
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 故意喂不在枚举里的值：zod 闸必须拦下（线上 JSON 载荷绕得过编译期类型，绕不过这道闸）
          provider: "azure" as never,
        }),
      ),
    ).toBe("BAD_REQUEST");
    expect(upsert).not.toHaveBeenCalled();
    upsert.mockRestore();
  });

  it("候选清单按类型拆开：字符串进本地候选、对象进远端表", async () => {
    const upsert = vi
      .spyOn(llmConfigRepository, "upsertSingleton")
      /* SAFETY: 类型断言已复核 */
      .mockResolvedValue(upsertedConfig);
    await caller().configSave({
      extraModels: ["llama3", { name: "gpt-x", baseUrl: "https://api.example/v1", apiKey: "k" }],
    });
    expect(upsert.mock.calls[0]?.[0]).toMatchObject({
      extraModels: ["llama3"],
    });
    /* 远端那一半断言落在**表里有什么**，不是「`replaceAll` 被调了几次」——
     * 拆分与两张表的写入范围已经从路由收进仓库层的那个入口（ISSUE #2592），
     * 盯调用点等于盯一个不再存在的位置。 */
    const rows = await remoteModelRepository.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: "gpt-x",
      baseUrl: "https://api.example/v1",
    });
    /* `list()` 读侧已解密（#3509），落盘形态只能读原始表行。 */
    expect(String(tdb.$tables.remoteModels[0]!.apiKey).startsWith("enc:v1:")).toBe(true);
    upsert.mockRestore();
  });

  it("没给 extraModels 时透传 undefined —— 不是空数组（折成空数组=替用户清空远端模型，A11 同族）", async () => {
    const upsert = vi
      .spyOn(llmConfigRepository, "upsertSingleton")
      /* SAFETY: 类型断言已复核 */
      .mockResolvedValue(upsertedConfig);
    seedRemoteModel(tdb, { name: "既有远端" });
    await caller().configSave({ model: "m1" });
    expect(upsert.mock.calls[0]?.[0]).toMatchObject({ extraModels: undefined });
    /* 反向那一半才是这条的落点：库里那行远端模型必须还在。只盯「传了 undefined」
     * 的话，某一层把它折成 `[]` 也照样绿（spy 记账看不到库）。 */
    expect((await remoteModelRepository.list()).map((r) => r.name)).toEqual(["既有远端"]);
    upsert.mockRestore();
  });

  it("回传的是脱敏后的配置，路由不自己拼一份", async () => {
    const upsert = vi
      .spyOn(llmConfigRepository, "upsertSingleton")
      /* SAFETY: 类型断言已复核 */
      .mockResolvedValue(upsertedConfig);
    const res = await caller().configSave({ model: "m1" });
    expect(res.config).toEqual({ provider: "remote", hasApiKey: true });
    upsert.mockRestore();
  });

  it("temperatureByTask 的任务类型不在枚举里 → BAD_REQUEST，且落库前就挡下", async () => {
    const upsert = vi.spyOn(llmConfigRepository, "upsertSingleton");
    expect(
      await codeOf(
        caller().configSave({
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 故意喂不在枚举里的键：zod 闸必须拦下（线上载荷可绕过编译期类型）
          temperatureByTask: {
            translate: 0.9,
          } as never,
        }),
      ),
    ).toBe("BAD_REQUEST");
    expect(
      await codeOf(
        caller().configSave({
          temperatureByTask: {
            txt2img: 0.7,
            img2video: 0.5,
            chat: 0.3,
            code: 0.2,
            creative: 0.8,
            review: 0.1,
          },
        }),
      ),
    ).toBe("OK");
    expect(upsert).toHaveBeenCalledTimes(1);
    upsert.mockRestore();
  });
});

describe("providers —— 供应商 / 模型的入参闸与全量回读（#3501）", () => {
  const saveProvider = (patch: Record<string, unknown> = {}) =>
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 用例故意用宽松 patch 造各种入参
    caller().providerSave({
      name: "Agnes",
      baseUrl: "https://platform.agnes-ai.com",
      apiFormat: "anthropic-messages",
      ...patch,
    } as never);

  it("providersGet 空库：先补种代码库预置供应商（用户配置仍为空）", async () => {
    /* #5660：空库第一次读会补种预置供应商 / 模型；它们不是用户配置，
     * builtIn=true，用户只需填 API Key。 */
    const state = await caller().providersGet();
    expect(state.providers.map((p) => p.name)).toEqual([
      "Agnes",
      "OpenAI",
      "Anthropic",
      "DeepSeek",
    ]);
    expect(state.providers.every((p) => p.builtIn)).toBe(true);
    expect(state.models.every((m) => m.builtIn)).toBe(true);
    expect(state.models.length).toBeGreaterThan(0);
  });

  it("providersGet 下发 presetEditable（与写入侧同一条 isDevCheckout，#5880）", async () => {
    shell.isDevCheckout.mockReturnValue(true);
    expect((await caller().providersGet()).presetEditable).toBe(true);
    shell.isDevCheckout.mockReturnValue(false);
    expect((await caller().providersGet()).presetEditable).toBe(false);
    shell.isDevCheckout.mockReturnValue(true);
  });

  it("providerSavePreset 把整条供应商写回基线，模型 id 按 slug + 名字重算", async () => {
    presets.readBuiltinProviders.mockReturnValue(
      Promise.resolve([
        {
          id: "builtin:provider:agnes",
          name: "Agnes",
          baseUrl: "https://apihub.agnes-ai.com",
          apiFormat: "chat-completions",
          models: [],
        },
      ]),
    );
    const saved = await caller().providerSavePreset({
      id: "builtin:provider:agnes",
      name: "Agnes 20",
      baseUrl: "https://apihub.agnes-ai.com",
      models: [{ name: "agnes-2.5-flash", kind: "chat" }],
    });
    expect(saved.relPath).toBe("src/lib/llm/builtin-providers.json");
    /* 断言读的是**路由真正交给写盘那一层的对象**（mock 的调用记录），
     * 而不是从路由的返回值里再推一次形状。 */
    const written = presets.saveBuiltinProviderPreset.mock.calls.at(-1)?.[0];
    if (!isWrittenSeed(written)) {
      throw new Error("providerSavePreset 没有把整条供应商交给写盘那一层");
    }
    expect(written.id).toBe("builtin:provider:agnes");
    expect(written.name).toBe("Agnes 20");
    expect(written.models[0]?.id).toBe("builtin:model:agnes:agnes-2.5-flash");
    /* 入参没带的格子按形态补默认，别把 undefined 写进基线。 */
    expect(written.models[0]?.contextWindow).toBeNull();
    expect(written.models[0]?.inputTypes).toEqual(["text"]);
  });

  it("providerSavePreset 拒写不在基线里的 id（只有预置可写回）", async () => {
    presets.readBuiltinProviders.mockReturnValue(Promise.resolve([]));
    await expect(
      caller().providerSavePreset({
        id: "builtin:provider:ghost",
        name: "Ghost",
        baseUrl: "https://ghost.example",
        models: [{ name: "m", kind: "chat" }],
      }),
    ).rejects.toThrow(/只有预置供应商可以保存为预置/);
    expect(presets.saveBuiltinProviderPreset).not.toHaveBeenCalled();
  });

  it("providerSave 新建 / 更新：回全量视图，密钥只报 hasApiKey，落库密文", async () => {
    const created = await saveProvider({ apiKey: "sk-provider" });
    expect(created.providers).toHaveLength(1);
    expect(created.providers[0]).toMatchObject({
      name: "Agnes",
      baseUrl: "https://platform.agnes-ai.com",
      apiFormat: "anthropic-messages",
      hasApiKey: true,
    });
    expect(created.providers[0]).not.toHaveProperty("apiKey");
    const providerId = created.providers[0]!.id;
    expect(String(tdb.$tables.llmProviders[0]!.apiKey).startsWith("enc:v1:")).toBe(true);

    // 更新不带 apiKey ⇒ 保持既有；显式 null ⇒ 清空（hasApiKey 跟着变 false）
    const updated = await caller().providerSave({
      id: providerId,
      name: "Agnes 2",
      baseUrl: "https://agnes.example.com",
      apiFormat: "responses",
    });
    expect(updated.providers[0]).toMatchObject({
      id: providerId,
      name: "Agnes 2",
      apiFormat: "responses",
      hasApiKey: true,
    });

    const cleared = await caller().providerSave({
      id: providerId,
      name: "Agnes 2",
      baseUrl: "https://agnes.example.com",
      apiFormat: "responses",
      apiKey: null,
    });
    expect(cleared.providers[0]?.hasApiKey).toBe(false);
    expect(tdb.$tables.llmProviders[0]!.apiKey).toBeNull();
  });

  it("providerSave 的 zod 闸：Base URL 非 http(s) / 空名 / 未知格式都 BAD_REQUEST，且不落库", async () => {
    for (const patch of [
      { baseUrl: "ftp://x" },
      { baseUrl: "not a url" },
      { name: "   " },
      { apiFormat: "grpc" },
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- 用例逐轮 await 以保持断言顺序
      expect(await codeOf(saveProvider(patch))).toBe("BAD_REQUEST");
    }
    expect(tdb.$tables.llmProviders).toEqual([]);
  });

  it("modelSave / modelToggle / modelDelete：全量回读、启停、删除", async () => {
    const providerId = (await saveProvider()).providers[0]!.id;
    const saved = await caller().modelSave({
      providerId,
      name: "claude-sonnet-4",
      kind: "chat",
      apiFormat: "responses",
      apiKey: "sk-model",
      contextWindow: 200_000,
      maxOutputTokens: 8192,
      inputTypes: ["text", "image"],
      capabilities: ["structured-output"],
      reasoningLevels: ["low", "high"],
      reasoningParamMapping: { param: "reasoning_effort", values: { low: "low" } },
      smartConfig: false,
    });
    expect(saved.models).toHaveLength(1);
    expect(saved.models[0]).toMatchObject({
      providerId,
      name: "claude-sonnet-4",
      kind: "chat",
      apiFormat: "responses",
      enabled: true,
      hasApiKey: true,
      contextWindow: 200_000,
      maxOutputTokens: 8192,
      inputTypes: ["text", "image"],
      capabilities: ["structured-output"],
      reasoningLevels: ["low", "high"],
      reasoningParamMapping: { param: "reasoning_effort", values: { low: "low" } },
      smartConfig: false,
    });
    expect(saved.models[0]).not.toHaveProperty("apiKey");
    const modelId = saved.models[0]!.id;

    const toggled = await caller().modelToggle({ id: modelId, enabled: false });
    expect(toggled.models[0]?.enabled).toBe(false);
    expect(tdb.$tables.remoteModels[0]!.enabled).toBe(0);

    const deleted = await caller().modelDelete({ id: modelId });
    expect(deleted.models.filter((m) => !m.builtIn)).toEqual([]);
    expect((await caller().providersGet()).models.filter((m) => !m.builtIn)).toEqual([]);
  });

  it("providerSetEnabled：供应商总开关只翻 enabled，不动模型行（#5891）", async () => {
    const providerId = (await saveProvider()).providers[0]!.id;
    await caller().modelSave({ providerId, name: "开关下的模型", kind: "chat" });

    const before = await caller().providersGet();
    expect(before.providers.find((p) => p.id === providerId)?.enabled).toBe(true);

    const off = await caller().providerSetEnabled({ id: providerId, enabled: false });
    expect(off.providers.find((p) => p.id === providerId)?.enabled).toBe(false);
    /* 模型行没被连带改动：只是候选侧按供应商状态过滤。 */
    expect(off.models.find((m) => m.name === "开关下的模型")?.enabled).toBe(true);
    expect(tdb.$tables.llmProviders.find((p) => p.id === providerId)?.enabled).toBe(0);

    const on = await caller().providerSetEnabled({ id: providerId, enabled: true });
    expect(on.providers.find((p) => p.id === providerId)?.enabled).toBe(true);
    expect(tdb.$tables.llmProviders.find((p) => p.id === providerId)?.enabled).toBe(1);
  });

  it("图像行的接口端点：下拉值落模型级适配器存档、白名单外回落默认第一项（#3656）", async () => {
    const providerId = (await saveProvider()).providers[0]!.id;

    /* 图像行：显式带 endpointPath → 落 workshopAdapters envelope 的那一格，
     * modelView 下发生效值 */
    const saved = await caller().modelSave({
      providerId,
      name: "m-image",
      kind: "image",
      endpointPath: "/v1/images/generations",
    });
    expect(saved.models[0]?.endpointPath).toBe("/v1/images/generations");
    /* workshopAdapters 列是 JSON 字符串（drizzle 侧 unknown）—— 解析成 doc 信封
     * 再比对，不做不安全断言（零回潮判据 no-unsafe-type-assertion） */
    const adaptersRaw: unknown = tdb.$tables.remoteModels[0]!.workshopAdapters;
    expect(JSON.parse(String(adaptersRaw))).toMatchObject({
      endpointPath: "/v1/images/generations",
      adapters: [],
    });

    /* 白名单外的值折成空串 → 读侧回落用途默认第一项（=「没选用第一项」） */
    const invalid = await caller().modelSave({
      providerId,
      id: saved.models[0]!.id,
      name: "m-image",
      kind: "image",
      endpointPath: "/not/known",
    });
    expect(invalid.models[0]?.endpointPath).toBe("/v1/images/generations");

    /* 文本行（或存 null）恒清空该格，视图下发 null */
    const chat = await caller().modelSave({
      providerId,
      id: saved.models[0]!.id,
      name: "m-image",
      kind: "chat",
      endpointPath: null,
    });
    expect(chat.models[0]?.endpointPath).toBeNull();
  });

  it("模型级接口格式：显式值优先，省略 = 跟随供应商默认（#3517）", async () => {
    const providerId = (await saveProvider({ apiFormat: "anthropic-messages" })).providers[0]!.id;

    const explicit = await caller().modelSave({
      providerId,
      name: "m-explicit",
      apiFormat: "responses",
    });
    expect(explicit.models[0]?.apiFormat).toBe("responses");

    const inherited = await caller().modelSave({ providerId, name: "m-inherit" });
    expect(inherited.models.find((m) => m.name === "m-inherit")?.apiFormat).toBe(
      "anthropic-messages",
    );
  });

  it("模型指向已删除的供应商：生效格式回落 OpenAI 兼容，不因孤儿行报错（#3517）", async () => {
    seedRemoteModel(tdb, { name: "orphan", providerId: "gone" });
    const state = await caller().providersGet();
    expect(state.models.find((m) => m.name === "orphan")).toMatchObject({
      name: "orphan",
      providerId: "gone",
      apiFormat: "chat-completions",
      builtIn: false,
    });
  });

  it("modelSave 的 zod 闸：缺 providerId / 空名 / 0 窗口 / 未知用途 / 未知输入类型都 BAD_REQUEST", async () => {
    const providerId = (await saveProvider()).providers[0]!.id;
    const base = { providerId, name: "m" };
    for (const patch of [
      { providerId: undefined },
      { providerId: "" },
      { name: "   " },
      { contextWindow: 0 },
      { maxOutputTokens: -1 },
      { kind: "audio" },
      { apiFormat: "grpc" },
      { inputTypes: ["audio"] },
      { capabilities: ["telepathy"] },
      { reasoningParamMapping: { param: "x", values: { low: 1 } } },
    ]) {
      // oxlint-disable-next-line no-await-in-loop, typescript/no-unsafe-type-assertion -- 逐轮 await 保顺序；故意喂非法入参
      expect(await codeOf(caller().modelSave({ ...base, ...patch } as never))).toBe("BAD_REQUEST");
    }
    expect(tdb.$tables.remoteModels).toEqual([]);
  });

  it("providerDelete 连名下模型一起删，并把剩余状态整份回读", async () => {
    const first = await saveProvider({ name: "Agnes" });
    const second = await saveProvider({ name: "Backup", baseUrl: "https://backup.example.com" });
    const dropId = first.providers[0]!.id;
    await caller().modelSave({ providerId: dropId, name: "owned-by-drop" });
    await caller().modelSave({
      providerId: second.providers.find((p) => p.name === "Backup")!.id,
      name: "owned-by-keep",
    });

    const after = await caller().providerDelete({ id: dropId });
    expect(after.providers.map((p) => p.name)).toEqual(["Backup"]);
    expect(after.models.map((m) => m.name)).toEqual(["owned-by-keep"]);
  });

  it("预置补种幂等：重复读不会多出行，用户的密钥 / 启停不被覆盖（#5660）", async () => {
    const first = await caller().providersGet();
    const provider = first.providers.find((p) => p.id === "builtin:provider:agnes");
    const model = first.models.find((m) => m.id === "builtin:model:agnes:agnes-2.5-flash");
    expect(provider?.builtIn).toBe(true);
    expect(model?.builtIn).toBe(true);

    await caller().providerSave({
      id: provider!.id,
      name: provider!.name,
      baseUrl: provider!.baseUrl,
      apiKey: "sk-preset",
    });
    await caller().modelToggle({ id: model!.id, enabled: false });

    const second = await caller().providersGet();
    expect(second.providers.map((p) => p.id)).toEqual(first.providers.map((p) => p.id));
    expect(second.models.map((m) => m.id)).toEqual(first.models.map((m) => m.id));
    expect(second.providers.find((p) => p.id === provider!.id)?.hasApiKey).toBe(true);
    expect(second.models.find((m) => m.id === model!.id)?.enabled).toBe(false);
  });

  it("同名用户供应商优先：不重复种预置供应商，也不往用户行下塞预置模型（#5660）", async () => {
    await caller().providerSave({
      name: "Agnes",
      baseUrl: "https://user.example",
    });
    const state = await caller().providersGet();
    const agnes = state.providers.filter((p) => p.name.toLowerCase() === "agnes");
    expect(agnes).toHaveLength(1);
    expect(agnes[0]?.builtIn).toBe(false);
    expect(state.models.some((m) => m.providerId === agnes[0]?.id)).toBe(false);
  });

  it("预置供应商 / 模型不可删除；模型可停用（#5660）", async () => {
    const state = await caller().providersGet();
    const provider = state.providers.find((p) => p.id === "builtin:provider:openai");
    const model = state.models.find((m) => m.id === "builtin:model:openai:gpt-4.1");
    expect(provider).toBeDefined();
    expect(model).toBeDefined();

    expect(await codeOf(caller().providerDelete({ id: provider!.id }))).toBe("PRECONDITION_FAILED");
    expect(await codeOf(caller().modelDelete({ id: model!.id }))).toBe("PRECONDITION_FAILED");
    expect(
      (await caller().modelToggle({ id: model!.id, enabled: false })).models.find(
        (m) => m.id === model!.id,
      )?.enabled,
    ).toBe(false);
  });

  it("providersGet 先把历史遗留模型迁进「默认供应商」再回读", async () => {
    seedRemoteModel(tdb, { name: "legacy" });
    const state = await caller().providersGet();
    const userProviders = state.providers.filter((p) => !p.builtIn);
    const userModels = state.models.filter((m) => !m.builtIn);
    expect(userProviders.map((p) => p.name)).toEqual(["默认供应商"]);
    expect(userModels).toHaveLength(1);
    expect(userModels[0]).toMatchObject({
      name: "legacy",
      providerId: userProviders[0]!.id,
      enabled: true,
      hasApiKey: false,
    });
  });
});

describe("modeContracts —— 契约口 id 的类型守卫", () => {
  const contract = (inputs: Array<string>) => ({
    contracts: [
      {
        mode: "TXT2IMG",
        inputs,
      },
    ],
  });

  it("契约口合法集合通过并原样交给存储层", async () => {
    await caller().modeContractsSave(contract(["prompt", "negative", "size", "reference-image-2"]));
    expect(contracts.saveModeContracts).toHaveBeenCalledTimes(1);
  });

  it("写回基线：合法集合通过并原样交给存储层（返回读回的两层）", async () => {
    const res = await caller().modeContractDefaultsSave(
      contract(["prompt", "negative", "size", "reference-image-2"]),
    );
    expect(contracts.saveModeContractDefaults).toHaveBeenCalledTimes(1);
    /* 返回的是**读回的两层**：configured = 写回存储层回执里的基线（mock 透传
     * zod 解析后的入参，单条契约原样）；contracts = 三层重读的生效注册表
     * （mock 的固定回执）。 */
    expect(res.configured).toEqual([
      { mode: "TXT2IMG", inputs: ["prompt", "negative", "size", "reference-image-2"] },
    ]);
    expect(res.contracts).toEqual([{ mode: "TXT2IMG" }]);
  });

  it("混进适配器侧的输入类型（aspect-ratio）→ BAD_REQUEST 且不落盘", async () => {
    expect(await codeOf(caller().modeContractsSave(contract(["prompt", "aspect-ratio"])))).toBe(
      "BAD_REQUEST",
    );
    expect(contracts.saveModeContracts).not.toHaveBeenCalled();
  });

  it("自定义口只认 text / image / number 三种 kind，且必须带序号", async () => {
    const send = (id: string) =>
      codeOf(
        caller().modeContractsSave({
          contracts: [
            {
              mode: "TXT2IMG",
              inputs: ["prompt"],
              customInputs: [
                {
                  id,
                  label: "参考",
                  /* SAFETY: 类型断言已复核 */
                  kind: "image" as const,
                },
              ],
            },
          ],
        }),
      );
    expect(await send("custom-image-2")).toBe("OK");
    // kind 不在白名单里 —— 下游按 kind 决定控件形态与接受哪一族端口，
    // 放过就是「存进去的口在界面上驱动不起来」。
    expect(await send("custom-audio-1")).toBe("BAD_REQUEST");
    // 缺序号：`custom-<kind>` 不是合法 id 形状（映射表按带序号的 id 存）。
    expect(await send("custom-image")).toBe("BAD_REQUEST");
  });

  it("读取走同一个出口（不在路由里再造一份默认契约）", async () => {
    const res = await caller().modeContractsGet();
    expect(res.contracts).toEqual([{ mode: "TXT2IMG" }]);
    /* 下发两层：成品配置基准（判「已改」）+ 生效注册表（显示 / 编辑）。 */
    expect(res.configured).toEqual([{ mode: "TXT2IMG" }]);
  });

  it("还原默认：模式码交给服务端移除覆盖（台账 E3 执行者）", async () => {
    const res = await caller().modeContractReset({ mode: "txt2img" });
    expect(contracts.resetModeContractOverride).toHaveBeenCalledWith("txt2img");
    expect(res.effective).toEqual({ mode: "TXT2IMG", inputs: ["prompt"] });
  });

  it("入参不再有「输出类别」那一格：带它提交也不打回，落盘时那一格消失（#4072）", async () => {
    /* 类别由模式码唯一决定，不再是可配项：zod 剥掉未声明的键 ⇒ 存量客户端
     * 带着 `output` 提交不会被拒，交给存储层的那一份里那一格已经没有了。 */
    const legacyContract = {
      mode: "TXT2IMG",
      inputs: ["prompt"],
      output: "video",
    };
    await caller().modeContractsSave({ contracts: [legacyContract] });
    expect(contracts.saveModeContracts).toHaveBeenCalledWith([
      { mode: "TXT2IMG", inputs: ["prompt"] },
    ]);
  });
});

describe("workshopAdapters —— 适配器形状与大写归一", () => {
  it("mode 归一成大写后再交给仓储（模式键的大小写只此一处决定）", async () => {
    const save = vi
      .spyOn(remoteModelRepository, "saveWorkshopAdaptersDoc")
      /* SAFETY: 类型断言已复核 */
      .mockResolvedValue({ endpointPath: "", adapters: [] });
    await caller().workshopAdaptersSave({
      name: "gpt-x",
      adapters: [
        {
          mode: "txt2img",
          inputs: [{ type: "prompt", field: "prompt" }],
        },
      ],
    });
    const passed = save.mock.calls[0]?.[1] ?? { endpointPath: "", adapters: [] };
    expect(passed.adapters[0]?.mode).toBe("TXT2IMG");
    save.mockRestore();
  });

  it("端点路径模型级共用（#3622）：入参带 endpointPath 一格，与模式无关", async () => {
    const save = vi
      .spyOn(remoteModelRepository, "saveWorkshopAdaptersDoc")
      /* SAFETY: 类型断言已复核 */
      .mockResolvedValue({ endpointPath: "", adapters: [] });
    await caller().workshopAdaptersSave({
      name: "gpt-x",
      endpointPath: "/v1/images/generations",
      adapters: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }] }],
    });
    expect(save.mock.calls[0]?.[1]).toMatchObject({ endpointPath: "/v1/images/generations" });
    save.mockRestore();
  });

  it("入参省略 endpointPath = 保住既有值（#3631）：适配页不再编辑这格", async () => {
    /* 「模型适配」页的保存不再带端点路径 —— 服务端必须拿库里既有的那个
     *（设置页「接口端点」下拉写的），不能把省略折成空串冲掉配置。 */
    seedRemoteModel(tdb, {
      name: "agnes-image",
      workshopAdapters: {
        endpointPath: "/v1/videos",
        adapters: [],
      },
    });
    const save = vi
      .spyOn(remoteModelRepository, "saveWorkshopAdaptersDoc")
      /* SAFETY: 类型断言已复核 */
      .mockResolvedValue({ endpointPath: "/v1/videos", adapters: [] });
    await caller().workshopAdaptersSave({
      name: "agnes-image",
      adapters: [{ mode: "t2v", inputs: [{ type: "prompt", field: "prompt" }] }],
    });
    expect(save.mock.calls[0]?.[1]).toMatchObject({ endpointPath: "/v1/videos" });
    save.mockRestore();
  });

  it("inputs 空数组 → BAD_REQUEST，不落库", async () => {
    const save = vi.spyOn(remoteModelRepository, "saveWorkshopAdaptersDoc");
    expect(
      await codeOf(
        caller().workshopAdaptersSave({
          name: "gpt-x",
          adapters: [{ mode: "img2img", inputs: [] }],
        }),
      ),
    ).toBe("BAD_REQUEST");
    expect(save).not.toHaveBeenCalled();
    save.mockRestore();
  });

  it("概览只收非空存档：每条给模型名与该模型已配的模式码清单", async () => {
    /* 「模型适配」页左栏的「已配」标记读这一格 —— 没配过的模型不出现在清单里。 */
    seedRemoteModel(tdb, {
      name: "agnes-image",
      workshopAdapters: {
        endpointPath: "/v1/images/generations",
        adapters: [
          { mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" },
          { mode: "I2I", inputs: [{ type: "image", field: "image" }], outputField: "" },
        ],
      },
    });
    seedRemoteModel(tdb, { name: "bare-model" });
    const res = await caller().workshopAdaptersSummary();
    expect(res.models).toEqual([
      { cloud: true, modes: ["T2I", "I2I"], name: "agnes-image", official: false },
    ]);
  });

  it("概览对整批模型只读一次基线文件（#5199），结果仍按模型名逐条对号", async () => {
    for (let i = 0; i < 25; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- 用例准备数据逐条 seed，与被测并发无关
      await Promise.resolve();
      seedRemoteModel(tdb, {
        name: `model-${i}`,
        workshopAdapters: {
          endpointPath: "",
          adapters: [
            { mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" },
          ],
        },
      });
    }
    const res = await caller().workshopAdaptersSummary();
    expect(res.models).toHaveLength(25);
    expect(defaults.readModelAdapterDefaultDocs).toHaveBeenCalledTimes(1);
    expect(defaults.mergeModelAdapterDefaultDocs).toHaveBeenCalledTimes(25);
  });

  it("读取按名字取整份存档（模型级 envelope），不隐式带上全部模型", async () => {
    const get = vi
      .spyOn(remoteModelRepository, "getWorkshopAdaptersDoc")
      /* SAFETY: 类型断言已复核 */
      .mockResolvedValue({ endpointPath: "", adapters: [] });
    await caller().workshopAdaptersGet({ name: "gpt-x" });
    expect(get).toHaveBeenCalledWith("gpt-x");
    get.mockRestore();
  });
});

describe("workshopAdaptersSaveOfficial —— 保存为官方预制（#5401）", () => {
  it("mode 归一成大写后写官方基线；端点省略取生效档现值", async () => {
    const get = vi
      .spyOn(remoteModelRepository, "getWorkshopAdaptersDoc")
      /* SAFETY: 类型断言已复核 */
      .mockResolvedValue({ endpointPath: "/v1/from-db", adapters: [] });
    await caller().workshopAdaptersSaveOfficial({
      name: "gpt-x",
      adapters: [{ mode: "txt2img", inputs: [{ type: "prompt", field: "prompt" }] }],
    });
    const passed = defaults.saveModelAdaptersAsOfficial.mock.calls[0]?.[1];
    expect(passed?.adapters[0]?.mode).toBe("TXT2IMG");
    expect(passed?.endpointPath).toBe("/v1/from-db");
    get.mockRestore();
  });

  it("显式 endpointPath 覆盖生效档现值（与 DB 保存同口径）", async () => {
    await caller().workshopAdaptersSaveOfficial({
      name: "gpt-x",
      endpointPath: "/custom",
      adapters: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }] }],
    });
    const passed = defaults.saveModelAdaptersAsOfficial.mock.calls[0]?.[1];
    expect(passed?.endpointPath).toBe("/custom");
  });

  it("inputs 空数组 → BAD_REQUEST，不写官方基线", async () => {
    expect(
      await codeOf(
        caller().workshopAdaptersSaveOfficial({
          name: "gpt-x",
          adapters: [{ mode: "T2I", inputs: [] }],
        }),
      ),
    ).toBe("BAD_REQUEST");
    expect(defaults.saveModelAdaptersAsOfficial).not.toHaveBeenCalled();
  });
});

describe("workshopAdaptersSummary —— 来源两档（#5401）", () => {
  it("下发 officialEditable（开发检出可写），并给每条模型标出官方 / 云端来源", async () => {
    seedRemoteModel(tdb, {
      name: "cloud-only",
      workshopAdapters: {
        endpointPath: "",
        adapters: [{ mode: "T2I", inputs: [{ type: "prompt", field: "p" }], outputField: "" }],
      },
    });
    defaults.readModelAdapterDefaultDocs.mockResolvedValue({
      "official-only": {
        endpointPath: "",
        adapters: [{ mode: "I2I", inputs: [{ type: "image", field: "i" }], outputField: "" }],
      },
    });
    defaults.mergeModelAdapterDefaultDocs.mockImplementation((name: string, dbDoc) =>
      name === "official-only"
        ? {
            endpointPath: "",
            adapters: [{ mode: "I2I", inputs: [{ type: "image", field: "i" }], outputField: "" }],
          }
        : dbDoc,
    );
    seedRemoteModel(tdb, { name: "official-only" });

    const res = await caller().workshopAdaptersSummary();
    expect(res.officialEditable).toBe(true);
    expect(res.models).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "cloud-only", cloud: true, official: false }),
        expect.objectContaining({ name: "official-only", cloud: false, official: true }),
      ]),
    );
    defaults.readModelAdapterDefaultDocs.mockResolvedValue({});
    defaults.mergeModelAdapterDefaultDocs.mockImplementation(
      (_name: string, dbDoc: RemoteModelAdaptersDoc) => dbDoc,
    );
  });

  it("正式包下发 officialEditable=false（界面据此藏起官方预制按钮）", async () => {
    shell.isDevCheckout.mockReturnValue(false);
    const res = await caller().workshopAdaptersSummary();
    expect(res.officialEditable).toBe(false);
    shell.isDevCheckout.mockReturnValue(true);
  });
});

describe("configGet —— 脱敏出口", () => {
  it("走 getConfigForClient 取脱敏配置，不顺手加载模式契约", async () => {
    await caller().configGet();
    expect(llmServer.getConfigForClient).toHaveBeenCalledTimes(1);
    expect(contracts.loadModeContractLayers).not.toHaveBeenCalled();
  });
});

describe("chatTest —— 对话测试（ISSUE #4080）", () => {
  it("调用方取消信号原样传给上游执行层", async () => {
    const controller = new AbortController();
    await caller(controller.signal).chatTest({ name: "qwen3-8b", local: true, prompt: "ping" });
    expect(workshopLlm.completeWorkshopLLMWithUsage.mock.calls.at(-1)?.[2]).toBe(controller.signal);
  });

  it("本地模型：连接参数取生效 LLM 配置，模型名换成被测的那个", async () => {
    const controller = new AbortController();
    const res = await caller(controller.signal).chatTest({
      name: "qwen3-8b",
      local: true,
      prompt: "ping",
    });
    expect(res.usage).toEqual({ completionTokens: 2, promptTokens: 3, totalTokens: 5 });
    expect(res.firstTokenMs).toBeNull();
    expect(res.durationMs).toBe(12);
    expect(workshopLlm.completeWorkshopLLMWithUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: "http://127.0.0.1:11434",
        apiKey: "local-key",
        model: "qwen3-8b",
      }),
      [{ role: "user", content: "ping" }],
      expect.any(AbortSignal),
    );
    expect(res).toMatchObject({
      reply: "pong",
      model: "qwen3-8b",
      endpoint: "http://127.0.0.1:11434/chat/completions",
    });
    expect(res.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("远端模型：按名解析连接参数（模型自己或其供应商的）", async () => {
    const controller = new AbortController();
    const res = await caller(controller.signal).chatTest({
      name: "remote-model",
      local: false,
      prompt: "ping",
    });
    expect(workshopLlm.completeWorkshopLLMWithUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: "https://remote.example/v1",
        apiKey: "remote-key",
        model: "remote-model",
      }),
      [{ role: "user", content: "ping" }],
      expect.any(AbortSignal),
    );
    expect(res.reply).toBe("pong");
  });

  it("对话参数进入 system 消息与采样配置，不把密钥放进请求体", async () => {
    workshopLlm.completeWorkshopLLMWithUsage.mockClear();
    await caller().chatTest({
      name: "remote-model",
      local: false,
      prompt: "ping",
      systemPrompt: "只回复 pong",
      temperature: 0.2,
      topP: 0.5,
      maxTokens: 128,
    });
    const call = workshopLlm.completeWorkshopLLMWithUsage.mock.calls.at(-1);
    expect(call?.[0]).toMatchObject({ temperature: 0.2, topP: 0.5, maxTokens: 128 });
    expect(call?.[1]).toEqual([
      { role: "system", content: "只回复 pong" },
      { role: "user", content: "ping" },
    ]);
    expect(JSON.stringify(call?.[1])).not.toContain("remote-key");
  });

  it("未声明采样能力的模型禁用 temperature / topP / maxTokens 并不下发", async () => {
    llmServer.resolveRemoteModelConnection.mockResolvedValueOnce({
      name: "remote-model",
      baseUrl: "https://remote.example/v1",
      apiKey: "remote-key",
      capabilities: ["structured-output"],
    });
    workshopLlm.completeWorkshopLLMWithUsage.mockClear();
    await caller().chatTest({
      name: "remote-model",
      local: false,
      prompt: "ping",
      temperature: 0.2,
      topP: 0.5,
      maxTokens: 128,
    });
    const call = workshopLlm.completeWorkshopLLMWithUsage.mock.calls.at(-1);
    expect(call?.[0]).toMatchObject({
      supportsTemperature: false,
      supportsTopP: false,
      supportsMaxTokens: false,
      temperature: 0.7,
      maxTokens: 2048,
    });
    expect(call?.[0]).not.toHaveProperty("topP");
    expect(call?.[1]).toEqual([{ role: "user", content: "ping" }]);
  });

  it("远端模型取不到或没有地址 → NOT_FOUND", async () => {
    expect(await codeOf(caller().chatTest({ name: "nope", local: false, prompt: "ping" }))).toBe(
      "NOT_FOUND",
    );
  });
});

describe("workshopAdaptersPreview / workshopAdaptersTest —— 联调验证两个口（#5764）", () => {
  it("预览：图像模式走 previewImageRequestViaApi，返回端点与请求体且 ok=true", async () => {
    const res = await caller().workshopAdaptersPreview({ model: "gpt-x", mode: "TXT2IMG" });
    expect(res).toMatchObject({
      ok: true,
      row: { endpoint: "https://api.example/v1/images/generations" },
    });
    const forwarded = apiChannel.previewImageRequestViaApi.mock.calls.at(-1)?.[0];
    expect(forwarded).toMatchObject({ model: "gpt-x", mode: "TXT2IMG" });
    expect(apiChannel.previewVideoSubmitViaApi).not.toHaveBeenCalled();
  });

  it("预览：视频模式走 previewVideoSubmitViaApi（模式码而非展示分类决定通道）", async () => {
    const res = await caller().workshopAdaptersPreview({ model: "gpt-x", mode: "I2V" });
    expect(res).toMatchObject({ ok: true, row: { endpoint: "https://api.example/v1/videos" } });
    expect(apiChannel.previewVideoSubmitViaApi).toHaveBeenCalledTimes(1);
    expect(apiChannel.previewImageRequestViaApi).not.toHaveBeenCalled();
  });

  it("预览：解析失败折成 ok=false + 可读文案，不把异常抛给调用方", async () => {
    apiChannel.previewImageRequestViaApi.mockRejectedValueOnce(new Error("模型未配置地址"));
    const res = await caller().workshopAdaptersPreview({ model: "gpt-x", mode: "TXT2IMG" });
    expect(res).toEqual({ ok: false, error: "模型未配置地址" });
  });

  it("真实测试：图像链路把端点 / 请求体 / 产物地址一起回给测试页", async () => {
    const res = await caller().workshopAdaptersTest({ model: "gpt-x", mode: "TXT2IMG" });
    expect(res).toMatchObject({
      ok: true,
      kind: "image",
      endpoint: "https://api.example/v1/images/generations",
      status: 200,
      extracted: "https://cdn.example/a.png",
    });
  });

  it("真实测试：失败按消息与状态码归类（鉴权 / 端点 / 请求体 / 产物提取）", async () => {
    const cases: Array<[number | null, string, string]> = [
      [401, "Unauthorized", "鉴权"],
      [null, "connect ECONNREFUSED", "端点"],
      [400, "invalid required field", "请求体"],
      [200, "未找到图片端口", "产物提取"],
      [502, "boom", "响应结构"],
    ];
    for (const [status, message, kind] of cases) {
      apiChannel.generateImageViaApi.mockImplementationOnce(
        (_req: unknown, opts?: { debug?: (row: unknown) => void }) => {
          opts?.debug?.({ body: {}, endpoint: "https://api.example/v1", status });
          return Promise.reject(new Error(message));
        },
      );
      // oxlint-disable-next-line no-await-in-loop -- 逐轮 await 以保持断言顺序与桩状态
      const res = await caller().workshopAdaptersTest({ model: "gpt-x", mode: "TXT2IMG" });
      expect(res).toMatchObject({ ok: false, errorKind: kind, status });
    }
  });

  it("两个口都要求 model / mode 非空（空串在闸上就是 BAD_REQUEST，不进通道）", async () => {
    expect(await codeOf(caller().workshopAdaptersPreview({ model: "", mode: "TXT2IMG" }))).toBe(
      "BAD_REQUEST",
    );
    expect(await codeOf(caller().workshopAdaptersTest({ model: "gpt-x", mode: "" }))).toBe(
      "BAD_REQUEST",
    );
  });
});

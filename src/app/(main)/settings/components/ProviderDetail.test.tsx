/**
 * `ProviderDetail` 的「保存为预置」（ISSUE #5880）判据。
 *
 * 这一颗按钮与「失焦即保存」是两档不同的落点：前者写进入库基线
 * （`builtin-providers.json`，跟代码走、要随代码提交才到别人机器），后者只落本机库。
 * 用例钉三件事：
 *   ① 显示判据是服务端下发的 `presetEditable`（与写入侧同一条 isDevCheckout），
 *      正式包里那颗按钮**不在**；
 *   ② 点它写回的是**界面上这一屏**（改名 / 改 Base URL / 模型清单），而不是库里的旧值；
 *   ③ 失败时留在原地报错、不冒充「已保存」。
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isRecord } from "~/lib/is-record";

import { ProviderDetail } from "./ProviderDetail";
import type { ProviderModelDialogs } from "../hooks/use-provider-model-dialogs";
import type { SettingsProviders } from "../hooks/use-settings-providers";
import type { UsageTestDialogs } from "../hooks/use-usage-test-dialogs";

/* 本仓不在 setup 里注册自动清理（`globals: false`），每份用例自己收尾。 */
afterEach(cleanup);

function isRecordShape(v: unknown): v is Record<string, unknown> {
  return isRecord(v);
}

/** 组件要读的那几个字段逐个给到（类型谓词收窄，与同目录兄弟用例同款样板）。 */
function requireProviders(v: unknown): SettingsProviders {
  if (
    !isRecordShape(v) ||
    !Array.isArray(v["models"]) ||
    !Array.isArray(v["providers"]) ||
    typeof v["saveAsPreset"] !== "function"
  ) {
    throw new Error("ProviderDetail 用例的数据桩缺少组件要读的字段");
  }
  /* 守卫已逐个核过组件读的字段；剩下的格子（busy / delete* / loading …）
   * 都给了桩值，类型层面靠这一句收口 —— 逐字段断言在这里只增加噪音。 */
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 构造完整桩：守卫已核过关键字段
  return v as unknown as SettingsProviders;
}

/* 这两个只透传给子组件，本用例不读它们的字段：形状断言在这里是噪音，
 * 桩掉即可（兄弟用例 `LlmRemoteSection.test.tsx` 同款做法）。 */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 类型层无法表达此处形状（测试夹具或边界已自行校验），刻意断言
const dialogs = {
  modelDialog: null,
  openAddModel: vi.fn(),
  openAddProvider: vi.fn(),
  providerDialog: null,
} as unknown as ProviderModelDialogs;
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 类型层无法表达此处形状（测试夹具或边界已自行校验），刻意断言
const usage = { usageTest: null } as unknown as UsageTestDialogs;

/** 一条预置供应商（视图形状；密钥只报「有没有配」）。 */
const provider = {
  id: "builtin:provider:agnes",
  name: "Agnes",
  baseUrl: "https://apihub.agnes-ai.com",
  apiFormat: "chat-completions",
  enabled: true,
  hasApiKey: false,
  builtIn: true,
};

const modelRow = {
  id: "builtin:model:agnes:agnes-2.5-flash",
  providerId: "builtin:provider:agnes",
  name: "agnes-2.5-flash",
  kind: "chat",
  enabled: true,
  builtIn: true,
  apiFormat: "chat-completions",
  capabilities: ["system-messages"],
  contextWindow: 128_000,
  maxOutputTokens: 8192,
  inputTypes: ["text", "image"],
  outputTypes: ["text"],
  reasoningLevels: [],
  reasoningParamMapping: null,
  endpointPath: null,
  extraBody: null,
  baseUrl: null,
  smartConfig: true,
};

function makeProviders(overrides: Record<string, unknown> = {}) {
  return requireProviders({
    busy: false,
    deleteModel: vi.fn(() => Promise.resolve({ ok: true })),
    deleteProvider: vi.fn(() => Promise.resolve({ ok: true })),
    errorText: null,
    loading: false,
    models: [modelRow],
    presetEditable: true,
    probe: vi.fn(() => Promise.resolve({ ok: true, detail: "ok" })),
    providers: [provider],
    refetch: vi.fn(),
    saveAsPreset: vi.fn(() =>
      Promise.resolve({ ok: true, relPath: "src/lib/llm/builtin-providers.json" }),
    ),
    saveModel: vi.fn(() => Promise.resolve({ ok: true })),
    saveProvider: vi.fn(() => Promise.resolve({ ok: true })),
    selected: provider,
    selectProvider: vi.fn(),
    toggleModel: vi.fn(() => Promise.resolve({ ok: true })),
    toggleProvider: vi.fn(() => Promise.resolve({ ok: true })),
    ...overrides,
  });
}

function renderDetail(p: SettingsProviders) {
  return render(<ProviderDetail d={dialogs} p={p} provider={provider} usage={usage} />);
}

describe("ProviderDetail「保存为预置」（#5880）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("开发检出里有一颗「保存为预置」按钮", () => {
    renderDetail(makeProviders());
    expect(screen.getByRole("button", { name: "保存为预置" })).toBeInTheDocument();
  });

  it("正式包（presetEditable=false）不渲染这颗按钮，也不念那句提示", () => {
    renderDetail(makeProviders({ presetEditable: false }));
    expect(screen.queryByRole("button", { name: "保存为预置" })).toBeNull();
    expect(screen.queryByText(/点「保存为预置」/)).toBeNull();
  });

  it("点它把界面上这一屏（改名 / Base URL / 模型清单）写回基线，并提示随代码提交", async () => {
    const p = makeProviders();
    renderDetail(p);

    fireEvent.change(screen.getByLabelText(/名称/), { target: { value: "Agnes 20" } });
    fireEvent.click(screen.getByRole("button", { name: "保存为预置" }));

    await waitFor(() => {
      expect(p.saveAsPreset).toHaveBeenCalledTimes(1);
    });
    const input = vi.mocked(p.saveAsPreset).mock.calls[0]?.[0];
    expect(input?.id).toBe("builtin:provider:agnes");
    expect(input?.name).toBe("Agnes 20");
    expect(input?.baseUrl).toBe("https://apihub.agnes-ai.com");
    expect(input?.models.map((m) => m.name)).toEqual(["agnes-2.5-flash"]);

    await waitFor(() => {
      expect(screen.getByText(/记得随代码提交/)).toBeInTheDocument();
    });
  });

  it("写入失败时留在原地报错，不冒充已保存", async () => {
    const saveAsPreset = vi.fn(() =>
      Promise.resolve({ ok: false, error: "预置写入失败（磁盘只读）" }),
    );
    renderDetail(makeProviders({ saveAsPreset }));

    fireEvent.click(screen.getByRole("button", { name: "保存为预置" }));

    await waitFor(() => {
      expect(screen.getByText(/预置写入失败/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/记得随代码提交/)).toBeNull();
  });
});

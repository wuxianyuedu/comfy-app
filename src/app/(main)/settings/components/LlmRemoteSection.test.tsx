/**
 * `LlmRemoteSection` 供应商卡片的判据（#3618）：
 * ① 卡片只显示必要内容 —— Base URL 不再出现在窄列清单里（必然截断成「已…」）；
 * ② 启停读数可见：第二行念「已启用 N/M」；
 * ③ 没有模型的供应商念「暂无模型」，不再念一句谁也读不出的地址。
 *
 * 三个 hook 全部换成读数固定的桩（unknown + 类型谓词收窄，见 `ComfyuiSection.test.tsx`
 * 的同款样板）；`selected` 留空让详情列走「还没有供应商」的空态 —— 本文件只判清单卡片。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isRecord } from "~/lib/is-record";

import { LlmRemoteSection } from "./LlmRemoteSection";
import type { ProviderModelDialogs } from "../hooks/use-provider-model-dialogs";
import type { ReadySettingsPageController } from "../hooks/use-settings-page";
import type { SettingsProviders } from "../hooks/use-settings-providers";
import type { UsageTestDialogs } from "../hooks/use-usage-test-dialogs";

function isController(v: unknown): v is ReadySettingsPageController {
  return isRecord(v);
}

function isLlmRemoteState(v: unknown): v is SettingsProviders {
  return (
    isRecord(v) &&
    typeof v["loading"] === "boolean" &&
    (v["errorText"] === null || typeof v["errorText"] === "string") &&
    Array.isArray(v["providers"]) &&
    Array.isArray(v["models"]) &&
    typeof v["selectProvider"] === "function" &&
    typeof v["toggleProvider"] === "function"
  );
}

function isLlmDialogs(v: unknown): v is ProviderModelDialogs {
  return (
    isRecord(v) &&
    v["modelDialog"] === null &&
    v["providerDialog"] === null &&
    typeof v["openAddProvider"] === "function"
  );
}

function isLlmUsage(v: unknown): v is UsageTestDialogs {
  return isRecord(v) && v["usageTest"] === null;
}

function requireState<T>(v: unknown, guard: (x: unknown) => x is T, label: string): T {
  if (!guard(v)) {
    throw new Error(`LlmRemoteSection 测试的${label}桩缺少组件要读的字段`);
  }
  return v;
}

const { holders } = vi.hoisted(() => {
  const slot: { dialogs: unknown; providers: unknown; usage: unknown } = {
    dialogs: null,
    providers: null,
    usage: null,
  };
  return { holders: slot };
});

vi.mock("../hooks/use-settings-providers", () => ({
  useSettingsProviders: () => requireState(holders.providers, isLlmRemoteState, "供应商数据"),
}));

vi.mock("../hooks/use-provider-model-dialogs", () => ({
  useProviderModelDialogs: () => requireState(holders.dialogs, isLlmDialogs, "弹窗态"),
}));

vi.mock("../hooks/use-usage-test-dialogs", () => ({
  useUsageTestDialogs: () => requireState(holders.usage, isLlmUsage, "实际使用弹窗态"),
}));

/* 本仓不在 setup 里注册自动清理（`globals: false`），每份用例自己收尾。 */
afterEach(cleanup);

beforeEach(() => {
  holders.dialogs = {
    modelDialog: null,
    openAddModel: vi.fn(),
    openAddProvider: vi.fn(),
    providerDialog: null,
  };
  holders.usage = { usageTest: null };
  holders.providers = {
    busy: false,
    deleteModel: vi.fn(),
    deleteProvider: vi.fn(),
    errorText: null,
    loading: false,
    models: [
      { id: "m1", providerId: "p1", enabled: true },
      { id: "m2", providerId: "p1", enabled: false },
      { id: "m3", providerId: "p2", enabled: true },
    ],
    probe: vi.fn(),
    providers: [
      {
        id: "p1",
        name: "agnes",
        baseUrl: "https://apihub.example/v1",
        apiFormat: "chat-completions",
        enabled: true,
        hasApiKey: true,
      },
      {
        id: "p2",
        name: "openrouter",
        baseUrl: "https://openrouter.example/v1",
        apiFormat: "chat-completions",
        enabled: false,
        hasApiKey: false,
      },
      {
        id: "p3",
        name: "空白供应商",
        baseUrl: "https://blank.example",
        apiFormat: "chat-completions",
        enabled: true,
        hasApiKey: false,
        builtIn: true,
      },
    ],
    refetch: vi.fn(),
    saveModel: vi.fn(),
    saveProvider: vi.fn(),
    selected: null,
    selectProvider: vi.fn(),
    toggleModel: vi.fn(),
    toggleProvider: vi.fn(() => Promise.resolve({ ok: true })),
  };
});

/** 本视图只把它透传给（已 mock 的）`useUsageTestDialogs`，任何可记录值都行。 */
const emptyController = requireState({}, isController, "设置页 controller");

function renderSection() {
  render(<LlmRemoteSection c={emptyController} />);
}

describe("LlmRemoteSection 供应商卡片（#3618）", () => {
  it("卡片不显示 Base URL", () => {
    renderSection();
    expect(screen.queryByText(/apihub\.example/)).toBeNull();
    expect(screen.queryByText(/openrouter\.example/)).toBeNull();
  });

  it("第二行念启停读数「已启用 N/M」", () => {
    renderSection();
    expect(screen.getByText(/已启用 1\/2/)).toBeInTheDocument();
    expect(screen.getByText(/已启用 1\/1/)).toBeInTheDocument();
  });

  it("没有模型的供应商念「暂无模型」；配了密钥的照常带「已配密钥」", () => {
    renderSection();
    expect(screen.getByText(/暂无模型/)).toBeInTheDocument();
    expect(screen.getByText(/已启用 1\/2 · 已配密钥/)).toBeInTheDocument();
  });

  it("代码库预置的供应商带「预置」标记（#5660）", () => {
    renderSection();
    expect(screen.getByText("空白供应商")).toBeInTheDocument();
    expect(screen.getByText("预置")).toBeInTheDocument();
  });

  it("读取失败时给 role=alert、原因、去向与重试出口（#5963）", () => {
    if (!isRecord(holders.providers)) {
      throw new Error("供应商桩缺少对象形状");
    }
    const refetch = vi.fn();
    Object.assign(holders.providers, {
      errorText: "磁盘不可读",
      providers: [],
      refetch,
      selected: null,
    });
    renderSection();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/读取供应商失败：磁盘不可读/);
    expect(alert).toHaveTextContent(/检查 data\/ 目录权限/);
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("加载态保留双栏骨架，不拿一行文本替换列表（#5963）", () => {
    if (!isRecord(holders.providers)) {
      throw new Error("供应商桩缺少对象形状");
    }
    Object.assign(holders.providers, { loading: true, providers: [], selected: null });
    renderSection();
    expect(screen.getByText("正在读取本机供应商配置…")).toBeInTheDocument();
    expect(screen.getByLabelText("正在读取供应商列表")).toBeInTheDocument();
    expect(screen.getByLabelText("正在读取供应商详情")).toBeInTheDocument();
  });

  it("供应商空态与模型空态都带就地出口（#5963）", () => {
    if (!isRecord(holders.providers)) {
      throw new Error("供应商桩缺少对象形状");
    }
    Object.assign(holders.providers, { models: [], providers: [], selected: null });
    const { rerender } = render(<LlmRemoteSection c={emptyController} />);
    fireEvent.click(screen.getByRole("button", { name: "新建供应商" }));
    if (!isRecord(holders.dialogs)) {
      throw new Error("弹窗态桩缺少对象形状");
    }
    const { openAddProvider } = holders.dialogs;
    if (typeof openAddProvider !== "function") {
      throw new Error("openAddProvider 不是函数");
    }
    expect(openAddProvider).toHaveBeenCalledTimes(1);

    const provider = {
      apiFormat: "chat-completions" as const,
      baseUrl: "https://blank.example",
      builtIn: true,
      enabled: true,
      hasApiKey: false,
      id: "p3",
      name: "空白供应商",
    };
    Object.assign(holders.providers, { providers: [provider], selected: provider });
    rerender(<LlmRemoteSection c={emptyController} />);
    expect(screen.getByText("这个供应商下还没有模型")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "添加模型" }));
    if (!isRecord(holders.dialogs)) {
      throw new Error("弹窗态桩缺少对象形状");
    }
    const { openAddModel } = holders.dialogs;
    if (typeof openAddModel !== "function") {
      throw new Error("openAddModel 不是函数");
    }
    expect(openAddModel).toHaveBeenCalledWith("p3");
  });

  it("删除供应商按钮是 24px 触控目标（#5963）", () => {
    if (!isRecord(holders.providers)) {
      throw new Error("供应商桩缺少对象形状");
    }
    const provider = {
      apiFormat: "chat-completions" as const,
      baseUrl: "https://apihub.example/v1",
      enabled: true,
      hasApiKey: true,
      id: "p1",
      name: "agnes",
    };
    Object.assign(holders.providers, { providers: [provider], selected: provider });
    renderSection();
    expect(screen.getByRole("button", { name: "删除供应商" }).className).toContain("h-6");
  });

  it("每个供应商有独立总开关，点开关只切启停、不切换选中项（#5891）", () => {
    const toggle = vi.fn(() => Promise.resolve({ ok: true }));
    const select = vi.fn();
    // 用可变桩替换（beforeEach 已装好 holders.providers 对象）
    if (!isRecord(holders.providers)) {
      throw new Error("供应商桩缺少对象形状");
    }
    Object.assign(holders.providers, { toggleProvider: toggle, selectProvider: select });
    renderSection();

    const off = screen.getByRole("switch", { name: "停用供应商 agnes" });
    expect(off).toHaveAttribute("aria-checked", "true");
    fireEvent.click(off);
    expect(toggle).toHaveBeenCalledWith("p1", false);
    expect(select).not.toHaveBeenCalled();

    const on = screen.getByRole("switch", { name: "启用供应商 openrouter" });
    expect(on).toHaveAttribute("aria-checked", "false");
  });
});

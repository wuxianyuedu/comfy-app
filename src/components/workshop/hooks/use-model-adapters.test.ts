// 「模型适配」逻辑层行为（ISSUE #3622 评论 1）：保存成功后**失效**存档与概览
// 两个查询 —— 此前保存只写库不碰缓存，页签切走再切回来时草稿按旧缓存播种，
// 刚配的模式「消失」一轮。本文件锁：① 保存后 invalidate 的 queryKey 对得上
// （存档按模型点名 + 概览整份）；② 保存返回值回灌草稿（与服务端归一化一致）；
// ③ 切换选中模型时草稿按新模型存档播种；④ 保存入参**不带**端点路径
// （#3631：端点是模型级配置，在设置页「接口端点」下拉配，本页不读不写）。
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as TanStackQuery from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useModelAdapters } from "./use-model-adapters";

/* 忙碌位替身的开关（声明在 vi.mock 之前：工厂闭包在调用时才读它）。 */
let busyFlag = false;

/* configGet 下发的配置（extraModels = 候选清单）与各模型的存档查询返回。
 * 存档 queryKey 的第三段**就是模型名本身**（本文件的 tRPC 替身把 input 展开
 * 成字符串段），这样 useQuery 替身取名字不需要任何断言。 */
let configData: unknown;
let adaptersByName: Record<string, unknown>;
let adaptersLoading = false;

const mutateAsync = vi.fn<(input: unknown) => Promise<unknown>>();

/* tRPC 只给「能对上 queryKey」的 options/queryKey 工厂 —— 数据态由下面替掉的
 * useQuery 直接给（与 use-queue-monitor.test.ts 同一做法）。 */
vi.mock("~/trpc/react", () => ({
  useTRPC: () => ({
    llm: {
      configGet: { queryOptions: () => ({ queryKey: ["llm", "configGet"] }) },
      workshopAdaptersGet: {
        queryOptions: (input: { name: string }) => ({
          queryKey: ["llm", "workshopAdaptersGet", input.name],
        }),
        queryKey: (input: { name: string }) => ["llm", "workshopAdaptersGet", input.name],
      },
      workshopAdaptersSave: {
        mutationOptions: () => ({ mutationKey: ["llm", "workshopAdaptersSave"] }),
      },
      workshopAdaptersSaveOfficial: {
        mutationOptions: () => ({ mutationKey: ["llm", "workshopAdaptersSaveOfficial"] }),
      },
      workshopAdaptersSummary: {
        queryOptions: () => ({ queryKey: ["llm", "workshopAdaptersSummary"] }),
        queryKey: () => ["llm", "workshopAdaptersSummary"],
      },
    },
  }),
}));

vi.mock("~/components/workshop/mode-contract/hooks/use-mode-contracts", () => ({
  useModeContracts: () => ({ contracts: [] }),
}));

vi.mock("~/components/ui/use-busy-action", () => ({
  useBusyAction: () => ({
    busy: busyFlag,
    run: (fn: () => Promise<unknown>) => fn(),
  }),
}));

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof TanStackQuery>();
  return {
    ...actual,
    useQuery: (options: { queryKey: ReadonlyArray<unknown> }) => {
      const [ns, ep, name] = options.queryKey;
      if (ns === "llm" && ep === "configGet") {
        return { data: configData, isLoading: false };
      }
      if (ns === "llm" && ep === "workshopAdaptersGet" && typeof name === "string") {
        return {
          data: adaptersLoading ? undefined : adaptersByName[name],
          isLoading: adaptersLoading,
          isError: false,
        };
      }
      if (ns === "llm" && ep === "workshopAdaptersSummary") {
        return { data: { models: [], officialEditable: true }, isLoading: false };
      }
      return { data: undefined, isLoading: false };
    },
    useMutation: () => ({ mutateAsync }),
  };
});

/** 独立 QueryClient + 替掉的 useQuery/useMutation；invalidate 偵測用 spy。 */
function renderAdapters() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const invalidateSpy = vi.spyOn(client, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  return { ...renderHook(() => useModelAdapters(), { wrapper }), invalidateSpy };
}

beforeEach(() => {
  busyFlag = false;
  configData = {
    config: {
      extraModels: [
        { baseUrl: "https://a/v1", kind: "image", name: "agnes-image" },
        { baseUrl: "https://b/v1", kind: "video", name: "sora-video" },
      ],
    },
  };
  adaptersByName = {};
  adaptersLoading = false;
  mutateAsync.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("useModelAdapters：保存后的缓存失效（#3622 评论 1）", () => {
  it("保存成功 → 失效该模型的存档查询与概览查询，并把返回值回灌草稿", async () => {
    adaptersByName["agnes-image"] = { endpointPath: "", adapters: [] };
    const { result, invalidateSpy } = renderAdapters();
    await expect.poll(() => result.current.candidates).toHaveLength(2);

    act(() => {
      result.current.selectModel("agnes-image");
    });
    await expect.poll(() => result.current.selectedModel).toBe("agnes-image");

    act(() => {
      result.current.addMode("T2I");
    });
    expect(result.current.draft.map((a) => a.mode)).toEqual(["T2I"]);

    mutateAsync.mockResolvedValue({
      endpointPath: "/v1/images/generations",
      adapters: [
        { mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" },
      ],
    });
    await act(async () => {
      await result.current.save();
    });

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["llm", "workshopAdaptersGet", "agnes-image"],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["llm", "workshopAdaptersSummary"],
    });
    /* 返回值回灌：草稿与服务端归一化后的形态一致。 */
    expect(result.current.draft.map((a) => a.mode)).toEqual(["T2I"]);
    expect(result.current.message?.kind).toBe("ok");
  });

  it("保存入参不带端点路径（#3631：这格在设置页配，本页不读不写）", async () => {
    adaptersByName["agnes-image"] = { endpointPath: "/x", adapters: [] };
    const { result } = renderAdapters();
    await expect.poll(() => result.current.candidates).toHaveLength(2);
    act(() => {
      result.current.selectModel("agnes-image");
    });
    await expect.poll(() => result.current.selectedModel).toBe("agnes-image");
    act(() => {
      result.current.addMode("T2I");
    });
    mutateAsync.mockResolvedValue({ endpointPath: "/x", adapters: [] });
    await act(async () => {
      await result.current.save();
    });
    const call: unknown = mutateAsync.mock.calls[0]?.[0];
    expect(call).toMatchObject({ name: "agnes-image" });
    /* 端点路径整格不出现在保存入参里 —— 服务端按「省略 = 保住既有」处理。 */
    const hasEndpointKey = (value: unknown): boolean =>
      value !== null && typeof value === "object" && "endpointPath" in value;
    expect(hasEndpointKey(call)).toBe(false);
  });

  it("切换选中模型：草稿按新模型的存档播种", async () => {
    adaptersByName = {
      "agnes-image": {
        endpointPath: "/i",
        adapters: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "" }],
      },
      "sora-video": { endpointPath: "/v", adapters: [] },
    };
    const { result } = renderAdapters();
    await expect.poll(() => result.current.candidates).toHaveLength(2);
    act(() => {
      result.current.selectModel("agnes-image");
    });
    await expect.poll(() => result.current.draft.map((a) => a.mode)).toEqual(["T2I"]);

    act(() => {
      result.current.selectModel("sora-video");
    });
    await expect.poll(() => result.current.selectedModel).toBe("sora-video");
    expect(result.current.draft).toEqual([]);
  });
});

describe("useModelAdapters：保存为官方预制（#5401）", () => {
  it("写官方基线后失效存档与概览查询，消息提示随代码提交", async () => {
    adaptersByName["agnes-image"] = { endpointPath: "", adapters: [] };
    const { result, invalidateSpy } = renderAdapters();
    await expect.poll(() => result.current.candidates).toHaveLength(2);

    act(() => {
      result.current.selectModel("agnes-image");
    });
    await expect.poll(() => result.current.selectedModel).toBe("agnes-image");
    act(() => {
      result.current.addMode("T2I");
    });

    mutateAsync.mockResolvedValue({
      doc: {
        endpointPath: "",
        adapters: [
          { mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" },
        ],
      },
      file: "/abs/src/lib/workshop/model-adapter-defaults.json",
      relPath: "src/lib/workshop/model-adapter-defaults.json",
    });
    await act(async () => {
      await result.current.saveOfficial();
    });

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["llm", "workshopAdaptersGet", "agnes-image"],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["llm", "workshopAdaptersSummary"],
    });
    expect(result.current.message?.kind).toBe("ok");
    expect(result.current.message?.text).toContain("随代码提交");
    /* 入参不带端点路径（与 DB 保存同口径）。 */
    const call: unknown = mutateAsync.mock.calls[0]?.[0];
    expect(call).toMatchObject({ name: "agnes-image" });
    const hasEndpointKey = (value: unknown): boolean =>
      value !== null && typeof value === "object" && "endpointPath" in value;
    expect(hasEndpointKey(call)).toBe(false);
  });

  it("开发检出可读出 officialEditable（正式包藏按钮的判据来自服务端）", async () => {
    const { result } = renderAdapters();
    await expect.poll(() => result.current.candidates).toHaveLength(2);
    expect(result.current.officialEditable).toBe(true);
  });
});
describe("useModelAdapters：dirty 与切换守卫（#5761/#5770）", () => {
  it("编辑后 dirty=true，切模型设 pendingAction，保存后 dirty=false", async () => {
    adaptersByName["agnes-image"] = {
      endpointPath: "",
      adapters: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "" }],
    };
    adaptersByName["sora-video"] = { endpointPath: "", adapters: [] };
    const { result } = renderAdapters();
    await expect.poll(() => result.current.candidates).toHaveLength(2);
    act(() => {
      result.current.selectModel("agnes-image");
    });
    await expect.poll(() => result.current.selectedModel).toBe("agnes-image");
    expect(result.current.dirty).toBe(false);

    act(() => {
      result.current.addMode("I2I");
    });
    expect(result.current.dirty).toBe(true);

    act(() => {
      result.current.selectModel("sora-video");
    });
    expect(result.current.pendingAction).toEqual({ kind: "switch", name: "sora-video" });
    expect(result.current.selectedModel).toBe("agnes-image");

    act(() => {
      result.current.discardPending();
    });
    await expect.poll(() => result.current.selectedModel).toBe("sora-video");
    expect(result.current.pendingAction).toBeNull();
  });
});

describe("useModelAdapters：切模型加载期间不按空数组播种", () => {
  it("查询延迟返回时加载期间新增的模式保留，数据到达后 baseline 与草稿都包含原存档模式", async () => {
    adaptersByName["agnes-image"] = {
      endpointPath: "",
      adapters: [
        { mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" },
      ],
    };
    adaptersLoading = true;
    const { result, rerender } = renderAdapters();
    await expect.poll(() => result.current.candidates).toHaveLength(2);
    act(() => {
      result.current.selectModel("agnes-image");
    });
    expect(result.current.adaptersLoading).toBe(true);
    expect(result.current.draft).toEqual([]);
    expect(result.current.savedBaseline).toEqual([]);

    act(() => {
      result.current.addMode("I2I");
    });
    expect(result.current.draft.map((a) => a.mode)).toEqual(["I2I"]);

    adaptersLoading = false;
    act(() => {
      rerender();
    });
    await expect.poll(() => result.current.savedBaseline.map((a) => a.mode)).toEqual(["T2I"]);
    expect(result.current.draft.map((a) => a.mode)).toEqual(["T2I", "I2I"]);
    expect(result.current.dirty).toBe(true);

    mutateAsync.mockResolvedValue({
      endpointPath: "",
      adapters: result.current.draft,
    });
    await act(async () => {
      await result.current.save();
    });
    const call: unknown = mutateAsync.mock.calls[0]?.[0];
    expect(call).toMatchObject({
      adapters: [
        expect.objectContaining({ mode: "T2I" }),
        expect.objectContaining({ mode: "I2I" }),
      ],
      name: "agnes-image",
    });
  });
});

describe("useModelAdapters：复制到其他模型后清理目标缓存并失效查询", () => {
  it("失效目标模型详情与概览查询，并清掉本页缓存里的目标草稿 / 基线", async () => {
    adaptersByName["agnes-image"] = { endpointPath: "", adapters: [] };
    const { result, invalidateSpy } = renderAdapters();
    await expect.poll(() => result.current.candidates).toHaveLength(2);
    act(() => {
      result.current.selectModel("agnes-image");
    });
    await expect.poll(() => result.current.selectedModel).toBe("agnes-image");
    act(() => {
      result.current.addMode("T2I");
    });
    expect(result.current.cachedDirtyModels(["agnes-image"])).toEqual(["agnes-image"]);

    await act(async () => {
      await result.current.invalidateAdapters(["agnes-image"]);
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["llm", "workshopAdaptersGet", "agnes-image"],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["llm", "workshopAdaptersSummary"],
    });
    expect(result.current.cachedDirtyModels(["agnes-image"])).toEqual([]);
  });
});

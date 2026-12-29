import type { Dispatch, SetStateAction } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RemoteModeAdapter } from "~/lib/workshop/remote-model-adapter";

import { ModelAdaptersView } from "./ModelAdaptersView";
import type { ModelAdaptersController } from "./hooks/use-model-adapters";
import type { useModeContracts } from "./mode-contract/hooks/use-mode-contracts";

let current: ModelAdaptersController;

vi.mock("~/trpc/react", () => ({
  useTRPCClient: () => ({
    llm: {
      workshopAdaptersGet: { query: vi.fn(() => Promise.resolve({ adapters: [] })) },
      workshopAdaptersPreview: { mutate: vi.fn(() => Promise.resolve({ ok: true, row: {} })) },
      workshopAdaptersTest: { mutate: vi.fn(() => Promise.resolve({ ok: true })) },
      workshopAdaptersSave: { mutate: vi.fn(() => Promise.resolve({ ok: true })) },
    },
  }),
}));

vi.mock("./hooks/use-model-adapters", () => ({
  useModelAdapters: () => current,
}));

function stubModeContracts(): ReturnType<typeof useModeContracts> {
  return {
    configured: [],
    contracts: [],
    devCheckout: true,
    loading: false,
    refetch: vi.fn<() => Promise<never>>(),
    resetToDefault: vi.fn<() => Promise<null>>(),
    save: vi.fn(),
    saving: false,
    resetting: false,
  };
}

function baseController(over: Partial<ModelAdaptersController> = {}): ModelAdaptersController {
  return {
    adaptersError: null,
    adaptersLoading: false,
    addMode: vi.fn(),
    cachedDirtyModels: vi.fn(() => []),
    cancelPending: vi.fn(),
    candidates: [
      { baseUrl: "https://a/v1", kind: "image", name: "agnes-image" },
      { baseUrl: "https://b/v1", kind: "image", name: "nova-image" },
      { baseUrl: "https://c/v1", kind: "video", name: "sora-video" },
    ],
    dirty: false,
    discardPending: vi.fn(),
    draft: [],
    error: null,
    invalidateAdapters: vi.fn(() => Promise.resolve()),
    loading: false,
    message: null,
    modeContracts: stubModeContracts(),
    officialEditable: false,
    officialSaving: false,
    pendingAction: null,
    reset: vi.fn(),
    retry: vi.fn(),
    save: vi.fn(() => Promise.resolve(true)),
    saveOfficial: vi.fn(() => Promise.resolve()),
    savePending: vi.fn(() => Promise.resolve()),
    savedBaseline: [],
    saving: false,
    selectedModel: "agnes-image",
    selectModel: vi.fn(),
    setDraft: vi.fn() as Dispatch<SetStateAction<Array<RemoteModeAdapter>>>,
    summary: [],
    ...over,
  };
}

afterEach(() => {
  cleanup();
});

describe("复制到其他模型：按源模型类别过滤目标", () => {
  it("图像模型的复制面板不出现视频模式和视频模型", async () => {
    const user = userEvent.setup();
    current = baseController({
      dirty: true,
      draft: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" }],
    });
    render(<ModelAdaptersView />);
    await user.click(screen.getByRole("button", { name: "复制到…" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByText("文生视频")).toBeNull();
    expect(within(dialog).queryByText("单图生视频")).toBeNull();
    expect(within(dialog).queryByLabelText("sora-video")).toBeNull();
    expect(within(dialog).getByLabelText("nova-image")).toBeInTheDocument();
  });
});

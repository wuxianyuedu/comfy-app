/**
 * AssetDetailModal 的四条视图契约（#5982）：
 *   P0 读取失败不再停在「读取中…」—— 给原因 + 重试；
 *   P1-a 复制成功 / 失败都就地有反馈（useCopyFeedback 驱动行内 role="alert"）；
 *   P1-b 徽标 / 表格 / 尾注共用一个 `hasParams` 口径，不再同时给出相反结论；
 *   P2-a 加载态是与真实内容同形的骨架，不再是一行居中文字。
 *
 * 视图是纯展示（数据经 props），无需真跑 tRPC；`ViewableImage` 之类的资源壳替身化，
 * `useCopyFeedback` 直接返回可注入的 copy 函数以驱动成功 / 失败两路。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { AssetRegeneratePlan, AssetRegeneratePrefill } from "~/lib/workshop/asset-regenerate";

import type { AssetDetail } from "./hooks/use-asset-library";

/* 剪贴板出口替身：让 copy 返回可控的 Promise，行内 alert 的成 / 败都能定向断言。 */
let copyResult = true;
const copyTextMock = vi.fn((_text: string): Promise<boolean> => Promise.resolve(copyResult));
vi.mock("~/lib/browser-io", () => ({
  copyText: (text: string) => copyTextMock(text),
}));

/* 预览壳走真实浏览器资源解析，测试里没必要 —— 替身成空 div。 */
vi.mock("~/components/ui/image-viewer", () => ({
  ViewableImage: () => <div data-testid="viewable-image-stub" />,
}));
vi.mock("~/components/ui/video-viewer", () => ({
  ViewableVideo: () => <div data-testid="viewable-video-stub" />,
}));

import { AssetDetailModal } from "./AssetDetailModal";

afterEach(() => {
  cleanup();
  copyResult = true;
  copyTextMock.mockClear();
});

/* 只填视图实际读的字段；AssetDetail 完整形状由 tRPC 输出决定（等价于 sqlite schema
 * 的 asset 行）。测试里给一份完整的行体即可，无需再 `as unknown as` 双跳。 */
function makeDetail(over: Partial<AssetDetail> = {}): AssetDetail {
  const base: AssetDetail = {
    category: "reference",
    createdAt: new Date(0),
    height: null,
    id: "a1",
    localPath: "C:/assets/demo.png",
    mediaType: "image",
    name: "demo.png",
    negativePrompt: null,
    params: null,
    projectId: null,
    prompt: null,
    scope: "public",
    sourceTaskId: null,
    subdir: null,
    userId: "user-a",
    width: null,
    workflowName: null,
  };
  return { ...base, ...over };
}

function renderModal(props: {
  asset?: AssetDetail | null;
  detailError?: string | null;
  onRegenerate?: (payload: AssetRegeneratePrefill) => void;
  onRetry?: () => void;
  regenerateError?: string | null;
  regeneratePlan?: AssetRegeneratePlan | null;
  retryRegenerate?: () => void;
}) {
  return render(
    <AssetDetailModal
      asset={props.asset ?? null}
      detailError={props.detailError ?? null}
      onClose={vi.fn()}
      onRegenerate={props.onRegenerate}
      onRetry={props.onRetry}
      open
      regenerateError={props.regenerateError ?? null}
      regeneratePlan={props.regeneratePlan ?? null}
      retryRegenerate={props.retryRegenerate}
    />,
  );
}

describe("AssetDetailModal — 读取失败 ≠ 停在读取中（#5982 P0）", () => {
  it("detailError 非空 → 错误条 + 重试；点重试透传到 onRetry，正文不再是骨架", () => {
    const onRetry = vi.fn();
    renderModal({
      asset: null,
      detailError: "网络请求失败，请检查应用服务是否正在运行",
      onRetry,
    });

    expect(screen.getByTestId("asset-detail-error")).toBeTruthy();
    expect(screen.getByText("读取资产详情失败")).toBeTruthy();
    /* 不再骗用户「正在读取」；DialogDescription 也换到「读取失败」。 */
    expect(screen.queryByText("正在读取资产…")).toBeNull();
    expect(screen.queryByText("读取中…")).toBeNull();
    expect(screen.getByText(/网络请求失败/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("detailError 为空且 asset 未到位 → 与真实内容同形的骨架，不再是一行居中文字（#5982 P2-a）", () => {
    renderModal({ asset: null });
    expect(screen.queryByText("读取中…")).toBeNull();
    /* 骨架至少四块：左 aspect-square + 两行文字，右侧若干参数行占位。
     * 弹窗走 portal → 节点挂在 body 上，不在 render container 内。 */
    const skeletons = document.querySelectorAll('[data-slot="skeleton"]');
    expect(skeletons.length).toBeGreaterThanOrEqual(4);
    const square = document.querySelector('[data-slot="skeleton"].aspect-square');
    expect(square).toBeTruthy();
  });
});

describe("AssetDetailModal — 参数是否完整只走一个口径（#5982 P1-b）", () => {
  it("params={} 且没有 workflowName → 徽标 / 尾注 / 复制按钮都判「无参数」，不再自相矛盾", () => {
    renderModal({ asset: makeDetail({ params: {} }) });
    expect(screen.getByText("● 缺生成参数")).toBeTruthy();
    expect(screen.queryByText("● 参数完整 · 可复现")).toBeNull();
    expect(screen.getByText(/没有保存生成参数，无法 1:1 复现/)).toBeTruthy();
    expect(screen.queryByText(/以上参数随资产一同保存/)).toBeNull();
    expect(screen.queryByRole("button", { name: /复制参数 JSON/ })).toBeNull();
  });

  it("params 只有空串值 → 同样判「无参数」（deriveAssetParamRows 会跳过空串）", () => {
    renderModal({ asset: makeDetail({ params: { prompt: "", seed: "" } }) });
    expect(screen.getByText("● 缺生成参数")).toBeTruthy();
    expect(screen.queryByText("● 参数完整 · 可复现")).toBeNull();
    expect(screen.queryByRole("button", { name: /复制参数 JSON/ })).toBeNull();
  });

  it("params 有实际值 → 徽标「参数完整」、尾注「1:1 重新生成」、复制按钮三处一致", () => {
    renderModal({
      asset: makeDetail({ params: { prompt: "a cat", seed: "42" } }),
    });
    expect(screen.getByText("● 参数完整 · 可复现")).toBeTruthy();
    expect(screen.getByText(/以上参数随资产一同保存/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /复制参数 JSON/ })).toBeTruthy();
    expect(screen.queryByText(/无法 1:1 复现/)).toBeNull();
  });
});

describe("AssetDetailModal — 复制不再静默（#5982 P1-a）", () => {
  it("复制成功 → 按钮切「已复制」，无 role=alert 提示", async () => {
    copyResult = true;
    renderModal({ asset: makeDetail({ params: { prompt: "a cat" } }) });
    fireEvent.click(screen.getByRole("button", { name: /复制参数 JSON/ }));
    expect(await screen.findByText("已复制")).toBeTruthy();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it("复制失败 → 行内 role=alert 给出「手动选中后复制」的出口，不再静默", async () => {
    copyResult = false;
    renderModal({ asset: makeDetail({ params: { prompt: "a cat" } }) });
    fireEvent.click(screen.getByRole("button", { name: /复制参数 JSON/ }));
    const alert = await waitForAlert();
    expect(alert?.textContent).toContain("复制失败");
    expect(alert?.textContent).toContain("参数 JSON");
    /* 按钮文案不假装成功。 */
    expect(screen.getByRole("button", { name: /复制参数 JSON/ })).toBeTruthy();
  });
});

async function waitForAlert(): Promise<HTMLElement | null> {
  /* copy() 的 then 是微任务，等它落定再查。 */
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
  return document.querySelector<HTMLElement>('[role="alert"]');
}

describe("AssetDetailModal 特效序列（#6613）", () => {
  /* 资产入库时原样继承任务 `params`，所以特效产物带得动 `sprite`：
   * 方形预览只看得到整张网格，这里要能像特效一样播 / 逐帧。 */
  it("资产带着 params.sprite ⇒ 详情里有播放与逐帧入口", () => {
    renderModal({
      asset: makeDetail({ params: { sprite: { columns: 4, fps: 12, frames: 8, loop: true } } }),
    });
    expect(screen.getByText("第 1 / 8 帧")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "下一帧" }));
    expect(screen.getByText("第 2 / 8 帧")).toBeInTheDocument();
  });

  it("没有该参数 / 形状不对 ⇒ 不出现播放入口（普通资产不变）", () => {
    renderModal({ asset: makeDetail({ params: { prompt: "a cat" } }) });
    expect(screen.queryByRole("button", { name: "播放序列" })).toBeNull();
    cleanup();
    renderModal({
      asset: makeDetail({ params: { sprite: { columns: 5, fps: 12, frames: 8 } } }),
    });
    expect(screen.queryByRole("button", { name: "播放序列" })).toBeNull();
  });
});

describe("AssetDetailModal 按参数重生成（FR-AL-04）", () => {
  const plan: AssetRegeneratePlan = {
    assetId: "a1",
    canRegenerate: true,
    fields: [
      {
        id: "prompt",
        label: "正向提示词",
        nextValue: "霓虹雨夜",
        snapshotValue: "霓虹雨夜",
        status: "same",
      },
    ],
    kind: "image",
    mode: "T2I",
    newSeed: 43,
    newSeedPrefill: {
      inputs: { prompt: "霓虹雨夜", seed: "43" },
      mode: "T2I",
      sourceAssetId: "a1",
      sourceAssetName: "demo.png",
      warnings: [],
    },
    prefill: {
      inputs: { prompt: "霓虹雨夜", seed: "42" },
      mode: "T2I",
      sourceAssetId: "a1",
      sourceAssetName: "demo.png",
      warnings: [],
    },
    unmatched: [],
    unmatchedMessage: null,
    warnings: [],
    workflowFound: true,
    workflowId: "wf-1",
    workflowMessage: null,
    workflowName: "flux-dev",
  };

  it("有生成参数的资产在详情里给「用此参数生成 / 换种子再出一张」，点击透传预填载荷", () => {
    const onRegenerate = vi.fn();
    renderModal({
      asset: makeDetail({ params: { prompt: "霓虹雨夜", seed: 42 } }),
      onRegenerate,
      regeneratePlan: plan,
    });
    expect(screen.getByText("按参数重新生成")).toBeInTheDocument();
    expect(screen.getByText("正向提示词")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "用此参数生成" }));
    expect(onRegenerate).toHaveBeenCalledWith(plan.prefill);
    fireEvent.click(screen.getByRole("button", { name: "换种子再出一张" }));
    expect(onRegenerate).toHaveBeenLastCalledWith(plan.newSeedPrefill);
  });

  it("手工上传（无参数）不渲染重生成区", () => {
    renderModal({
      asset: makeDetail({ params: { sourceKey: "upload" } }),
      regeneratePlan: { ...plan, canRegenerate: false },
    });
    expect(screen.queryByText("按参数重新生成")).toBeNull();
  });

  it("仅带 sourceKey 的资产三处口径一致判「缺生成参数」", () => {
    renderModal({
      asset: makeDetail({ params: { sourceKey: "upload" } }),
      regeneratePlan: { ...plan, canRegenerate: false },
    });
    expect(screen.getByText("● 缺生成参数")).toBeTruthy();
    expect(screen.queryByText("● 参数完整 · 可复现")).toBeNull();
    expect(screen.getByText(/没有保存生成参数，无法 1:1 复现/)).toBeTruthy();
  });

  it("plan.canRegenerate=false 时徽标 / 尾注不再承诺可复现，并给出不可重生成原因", () => {
    renderModal({
      asset: makeDetail({ params: { prompt: "霓虹雨夜", seed: 42 } }),
      onRegenerate: vi.fn(),
      regeneratePlan: {
        ...plan,
        canRegenerate: false,
        unmatchedMessage: "工作流已不存在或不可用（wf-1）",
        workflowFound: false,
        workflowMessage: "工作流已不存在或不可用（wf-1）",
      },
    });
    expect(screen.getByText("● 参数完整 · 不可直接复现")).toBeTruthy();
    expect(screen.queryByText("● 参数完整 · 可复现")).toBeNull();
    expect(screen.queryByText(/任何时候都可 1:1 重新生成/)).toBeNull();
    expect(screen.getByText(/无法直接 1:1\s*重新生成/)).toBeTruthy();
    expect(screen.getByText("无法按参数直接重新生成")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "用此参数生成" })).toBeNull();
  });

  it("重生成计划读取失败时给重试出口并透传 retryRegenerate", () => {
    const retryRegenerate = vi.fn();
    renderModal({
      asset: makeDetail({ params: { prompt: "霓虹雨夜", seed: 42 } }),
      regenerateError: "网络不可用",
      retryRegenerate,
    });
    expect(screen.getByRole("alert").textContent).toContain("网络不可用");
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(retryRegenerate).toHaveBeenCalledTimes(1);
  });
});

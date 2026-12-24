/**
 * 历史详情弹窗的提示词展示格（ISSUE #4665）：提示词这类长文案在参数表里
 * 定高 + 纵向滚动查看，不再把弹窗内容无限拉长。工坊参数（契约口 prompt）
 * 与工作流参数（pin 名 prompt / positive_prompt）两条来路都要命中。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "~/components/studio/panels/ToastProvider.tsx";
import { TooltipProvider } from "~/components/ui/tooltip";

import { HistoryDetailModal } from "./HistoryDetailModal";
import type { TaskDetail } from "./history-types";

const widthDescriptors = new Map<string, PropertyDescriptor | undefined>();

afterEach(() => {
  cleanup();
  for (const name of ["scrollWidth", "clientWidth"] as const) {
    const original = widthDescriptors.get(name);
    if (original) {
      Object.defineProperty(HTMLElement.prototype, name, original);
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, name);
    }
  }
  widthDescriptors.clear();
});

/** TaskDetail 很大，这里只造测试关心的 params，其余字段按数据库行的必填形状补齐。 */
const TASK_DETAIL_BASE: TaskDetail = {
  id: "t-1",
  userId: "u-test",
  type: "image",
  prompt: "",
  negativePrompt: null,
  params: {},
  workflowName: "wf-test",
  modelName: null,
  workflowSnapshot: null,
  projectId: null,
  shotId: null,
  referenceImages: null,
  parentId: null,
  status: "SUCCEEDED",
  sortOrder: 0,
  promptId: null,
  progress: 0,
  resultImages: null,
  logs: null,
  rawCli: null,
  error: null,
  validationErrors: null,
  createdAt: new Date(0),
  finishedAt: null,
  claimedBy: null,
  claimedAt: null,
  execPayload: null,
  progressNode: null,
  images: [],
};

const LONG_PROMPT = "一段很长的提示词。".repeat(60);

function renderModal(detail: TaskDetail) {
  return render(
    <TooltipProvider delay={0}>
      <ToastProvider>
        <HistoryDetailModal
          detail={detail}
          detailId={detail.id}
          detailLoading={false}
          modeContracts={null}
          onClose={vi.fn()}
          workflowIO={{}}
        />
      </ToastProvider>
    </TooltipProvider>,
  );
}

/** happy-dom 不做真实布局；只把点名的身份文本桩成「内容比容器宽」。 */
function stubIdentityTextWidth(...fullTexts: Array<string>) {
  const identities = new Set(fullTexts);
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const isIdentity = (el: HTMLElement) => identities.has(el.textContent ?? "");
  for (const [name, value] of [
    ["scrollWidth", 360],
    ["clientWidth", 120],
  ] as const) {
    if (!widthDescriptors.has(name)) {
      widthDescriptors.set(name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name));
    }
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) {
        return isIdentity(this) ? value : 0;
      },
    });
  }
}

/** 失败档（#5697）：详情读不到时的两种形态（失败 / 不存在）。 */
function renderModalFailure(props: {
  detailError: string;
  detailMissing?: boolean;
  onRetryDetail?: () => void;
}) {
  return render(
    <ToastProvider>
      <HistoryDetailModal
        detail={null}
        detailError={props.detailError}
        detailId="t-1"
        detailLoading={false}
        detailMissing={props.detailMissing ?? false}
        modeContracts={null}
        onClose={vi.fn()}
        onRetryDetail={props.onRetryDetail ?? vi.fn()}
        workflowIO={{}}
      />
    </ToastProvider>,
  );
}

describe("HistoryDetailModal 读取失败 ≠ 不存在（#5697）", () => {
  it("读取失败：说「读取失败」并给重试，不说「未找到任务」", () => {
    const onRetryDetail = vi.fn();
    renderModalFailure({ detailError: "网络请求失败，请检查应用服务是否正在运行", onRetryDetail });

    expect(screen.getByText("读取任务详情失败")).toBeTruthy();
    expect(screen.queryByText("未找到任务。")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onRetryDetail).toHaveBeenCalledTimes(1);
  });

  it("没有详情数据：未找到也走「标题 + 说明 + 关闭」，不留一行散文（#6104）", () => {
    render(
      <ToastProvider>
        <HistoryDetailModal
          detail={null}
          detailError={null}
          detailId="t-1"
          detailLoading={false}
          modeContracts={null}
          onClose={vi.fn()}
          workflowIO={{}}
        />
      </ToastProvider>,
    );

    expect(screen.getByText("任务不存在")).toBeTruthy();
    expect(screen.getByText("这条任务记录已被删除，或不属于当前用户。")).toBeTruthy();
    const panel = document.querySelector<HTMLElement>('[data-history-detail-missing="true"]');
    expect(panel).not.toBeNull();
    expect(within(panel!).getByRole("button", { name: "关闭" })).toBeTruthy();
  });

  it("确实不存在：说「任务不存在」，不给重试（重试也没用）", () => {
    renderModalFailure({ detailError: "NOT_FOUND", detailMissing: true });

    expect(screen.getByText("任务不存在")).toBeTruthy();
    const panel = document.querySelector<HTMLElement>('[data-history-detail-error="true"]');
    expect(panel).not.toBeNull();
    expect(within(panel!).queryByRole("button", { name: "重试" })).toBeNull();
    expect(within(panel!).getByRole("button", { name: "关闭" })).toBeTruthy();
  });
});

describe("HistoryDetailModal 生成耗时（ISSUE #5115）", () => {
  it("终态任务在头部显示与卡片同口径的耗时", () => {
    renderModal({
      ...TASK_DETAIL_BASE,
      claimedAt: new Date("2026-11-26T10:00:00.000Z"),
      finishedAt: new Date("2026-11-26T10:00:45.000Z"),
    });
    expect(screen.getByText("耗时 45s")).toBeTruthy();
  });

  it("没有终态时刻不渲染耗时盒子", () => {
    renderModal(TASK_DETAIL_BASE);
    expect(screen.queryByText(/耗时/)).toBeNull();
  });
});

describe("HistoryDetailModal 提示词定高滚动（ISSUE #4665）", () => {
  it("工坊参数里的提示词行：值在定高滚动格里（h-24 + overflow-y-auto）", () => {
    renderModal({
      ...TASK_DETAIL_BASE,
      params: { prompt: LONG_PROMPT, negative: "低质量", workflow: "wf-1" },
    });
    const promptEl = screen.getByText(LONG_PROMPT);
    expect(promptEl.className).toContain("h-24");
    expect(promptEl.className).toContain("overflow-y-auto");
  });

  it("工作流参数里的 prompt pin 同样定高滚动；其余参数值不套滚动格", () => {
    renderModal({
      ...TASK_DETAIL_BASE,
      params: {
        workflow: "wf-1",
        workflowInputs: [
          { nodeId: "6", name: "prompt", value: LONG_PROMPT },
          { nodeId: "3", name: "seed", value: 42 },
        ],
      },
    });
    const promptEl = screen.getByText(LONG_PROMPT);
    expect(promptEl.className).toContain("h-24");
    expect(promptEl.className).toContain("overflow-y-auto");
    const seedEl = screen.getByText("42");
    expect(seedEl.className).not.toContain("overflow-y-auto");
  });
});

describe("HistoryDetailModal 纯查看（#4841）", () => {
  const DETAIL_WITH_IMAGE: TaskDetail = {
    ...TASK_DETAIL_BASE,
    params: { prompt: "x", workflow: "wf-1" },
    images: [
      {
        id: "img-1",
        taskId: "t-1",
        localPath: "/api/generated/t-1/img_0.png",
        mediaType: "image",
        seed: null,
        width: 1024,
        height: 1024,
        isCover: false,
        sortIndex: 0,
        humanRating: null,
        isFavorite: false,
      },
    ],
  };

  it("产物图上不再挂评分 / 收藏行（详情回归纯查看，评分入口已撤）", () => {
    renderModal(DETAIL_WITH_IMAGE);
    expect(screen.queryByLabelText("1 星")).toBeNull();
    expect(screen.queryByLabelText("5 星")).toBeNull();
    expect(screen.queryByLabelText("收藏")).toBeNull();
    expect(screen.queryByLabelText("取消收藏")).toBeNull();
  });

  it("不再有「放大 / 局部重绘」区块与它的提交按钮", () => {
    renderModal(DETAIL_WITH_IMAGE);
    expect(screen.queryByText("放大 / 局部重绘")).toBeNull();
    expect(screen.queryByText("提交")).toBeNull();
    expect(screen.queryByText("放大重出")).toBeNull();
    expect(screen.queryByText("局部重绘")).toBeNull();
  });

  it("查看能力保留：产物、打开目录与下载工作流还在", () => {
    renderModal(DETAIL_WITH_IMAGE);
    expect(screen.getByText("产物")).toBeTruthy();
    expect(screen.getByText("打开目录")).toBeTruthy();
    expect(screen.getByText("下载工作流")).toBeTruthy();
  });

  it("产物下载链接键盘聚焦可见：focus-visible / focus-within 都有可见形态（#5703）", () => {
    renderModal(DETAIL_WITH_IMAGE);
    const download = screen.getByRole("link", { name: "下载" });
    /* 默认透明只为不挡缩略图；键盘 Tab 到它（或焦点在卡片内）时必须显现。 */
    expect(download.className).toContain("opacity-0");
    expect(download.className).toContain("group-focus-within:opacity-100");
    expect(download.className).toContain("focus-visible:opacity-100");
    expect(download.className).toContain("focus-visible:ring-2");
    /* 触屏 / 无 hover 环境默认可见，不要求用户先悬停。 */
    expect(download.className).toContain("[@media(hover:none)]:opacity-100");
  });
});

describe("HistoryDetailModal 视频产物（ISSUE #5556）", () => {
  const DETAIL_WITH_VIDEO: TaskDetail = {
    ...TASK_DETAIL_BASE,
    images: [
      {
        id: "img-1",
        taskId: "t-1",
        localPath: "/api/generated/t-1/clip_0.mp4",
        mediaType: "video",
        seed: null,
        width: 1280,
        height: 720,
        isCover: false,
        sortIndex: 0,
        humanRating: null,
        isFavorite: false,
      },
    ],
  };

  it("视频产物点开走统一视频查看器（原生控件），关闭后网格还在", () => {
    renderModal(DETAIL_WITH_VIDEO);
    fireEvent.click(screen.getByRole("button", { name: "查看视频：任务产物 1" }));

    const slot = document.querySelector('[data-slot="video-viewer"]');
    if (!(slot instanceof HTMLElement)) {
      throw new Error("任务详情里的视频产物应当能打开统一视频查看器");
    }
    expect(slot.textContent).toContain("任务产物 1");
    expect(slot.querySelector("video")?.controls).toBe(true);

    fireEvent.click(within(slot).getByLabelText("关闭"));
    expect(document.querySelector('[data-slot="video-viewer"]')).toBeNull();
    expect(screen.getByRole("button", { name: "查看视频：任务产物 1" })).toBeTruthy();
  });
});

describe("HistoryDetailModal 工作流参数按 IO 端口渲染", () => {
  const ioMap = {
    "6::widget::replace": {
      direction: "input" as const,
      kind: "widget",
      nodeId: "6",
      name: "replace",
      label: "prompt",
      defaultValue: "默认提示词",
    },
    "8::widget::seed": {
      direction: "input" as const,
      kind: "widget",
      nodeId: "8",
      name: "seed",
      label: "种子",
      defaultValue: 42,
    },
  };

  function renderWithIO(detail: TaskDetail) {
    return render(
      <ToastProvider>
        <HistoryDetailModal
          detail={detail}
          detailId={detail.id}
          detailLoading={false}
          onClose={vi.fn()}
          workflowIO={ioMap}
        />
      </ToastProvider>,
    );
  }

  it("列 IO 作者标签而不是内部 widget 名，没提交值时标注「默认值」", () => {
    renderWithIO(TASK_DETAIL_BASE);
    expect(screen.getByText("prompt")).toBeTruthy();
    expect(screen.queryByText("replace")).toBeNull();
    expect(screen.getByText("默认提示词")).toBeTruthy();
    expect(screen.getAllByText("默认值")).toHaveLength(2);
  });

  it("提交值覆盖默认值，且带 prompt 标签的长文本仍定高滚动", () => {
    renderWithIO({
      ...TASK_DETAIL_BASE,
      params: {
        workflow: "w",
        workflowInputs: [{ nodeId: "6", name: "replace", value: LONG_PROMPT }],
      },
    });
    const promptEl = screen.getByText(LONG_PROMPT);
    expect(promptEl.className).toContain("h-24");
    expect(promptEl.className).toContain("overflow-y-auto");
    /* 提示词被覆盖 ⇒ 不再标「默认值」；种子仍是默认值。 */
    expect(screen.getAllByText("默认值")).toHaveLength(1);
  });

  it("「默认值」角标与值同行、放在行首（不是吊在值下方的第二行）", () => {
    renderWithIO(TASK_DETAIL_BASE);
    const badge = screen.getAllByText("默认值")[0]!;
    /* 角标是值单元格的第一个元素（行首），容器不再用 flex-col 堆叠 ——
       行高被相邻长值撑开时角标吊在半空的现场就是那份堆叠排出来的。 */
    expect(badge.parentElement?.className).not.toContain("flex-col");
    expect(badge.parentElement?.firstElementChild).toBe(badge);
  });
});

describe("HistoryDetailModal 模式 / 模型名 / 参考图（ISSUE #4855）", () => {
  it("头部展示模式标签与模型名（与列表卡同一套身份信息）", () => {
    renderModal({ ...TASK_DETAIL_BASE, type: "I2I", modelName: "minimax_h3" });
    expect(screen.getByText("图像编辑")).toBeTruthy();
    expect(screen.getByText("minimax_h3")).toBeTruthy();
  });

  it("工作流没挂模型标签时，模型名回落工作流名", () => {
    renderModal({
      ...TASK_DETAIL_BASE,
      type: "T2I",
      modelName: null,
      workflowName: "我的工作流",
    });
    expect(screen.getByText("文生图")).toBeTruthy();
    expect(screen.getByText("我的工作流")).toBeTruthy();
  });

  it("参考图逐张展示：走 /api/images 代理（type=input），文件名可读", () => {
    renderModal({
      ...TASK_DETAIL_BASE,
      type: "I2I",
      referenceImages: ["ref-a.png", "ref-b.png"],
    });
    expect(screen.getByText("参考图")).toBeTruthy();
    expect(screen.getByText("2 张")).toBeTruthy();
    expect(screen.getByAltText("参考图 1").getAttribute("src")).toBe(
      "/api/images?filename=ref-a.png&type=input",
    );
    expect(screen.getByAltText("参考图 2").getAttribute("src")).toBe(
      "/api/images?filename=ref-b.png&type=input",
    );
    expect(screen.getByText("ref-a.png")).toBeTruthy();
    expect(screen.getByText("ref-b.png")).toBeTruthy();
  });

  it("有图片产物 + 参考图 ⇒ 给「原图对比」；只有产物没参考图 ⇒ 不给", () => {
    const product = {
      height: 1024,
      humanRating: null,
      id: "img-1",
      isCover: false,
      isFavorite: false,
      localPath: "/api/generated/t-1/out_0.png",
      mediaType: "image" as const,
      seed: null,
      sortIndex: 0,
      taskId: "t-1",
      width: 1024,
    };
    renderModal({
      ...TASK_DETAIL_BASE,
      images: [product],
      referenceImages: ["ref-a.png", "ref-b.png"],
    });
    expect(screen.getByRole("radiogroup", { name: "对比方式" })).toBeTruthy();
    /* 两条参考图 ⇒ 下拉给两条候选（默认第一张），地址同样走 /api/images 代理。 */
    expect(screen.getByRole("combobox", { name: "选择原图" })).toBeTruthy();
    expect(screen.getByAltText("原图").getAttribute("src")).toBe(
      "/api/images?filename=ref-a.png&type=input",
    );
    cleanup();
    renderModal({ ...TASK_DETAIL_BASE, images: [product] });
    expect(screen.queryByRole("radiogroup", { name: "对比方式" })).toBeNull();
  });

  it("画布通路的 params.inputImage 也算参考图；没有参考图时不摆这一块", () => {
    const view = renderModal({
      ...TASK_DETAIL_BASE,
      params: { inputImage: "canvas-ref.png" },
    });
    expect(screen.getByAltText("参考图 1")).toBeTruthy();
    expect(screen.getByText("canvas-ref.png")).toBeTruthy();
    view.unmount();
    renderModal({ ...TASK_DETAIL_BASE, params: { prompt: "x" } });
    expect(screen.queryByText("参考图")).toBeNull();
  });

  it("长模型名截断后可悬停看全文，并保留原有收缩与截断类名", async () => {
    const user = userEvent.setup();
    const modelName = "a-very-long-checkpoint-model-name-that-needs-full-text-visible.safetensors";
    stubIdentityTextWidth(modelName);
    renderModal({ ...TASK_DETAIL_BASE, type: "I2I", modelName });

    const model = screen.getByText(modelName);
    expect(model.className).toContain("min-w-0");
    expect(model.className).toContain("truncate");
    expect(model).not.toHaveAttribute("title");

    await user.hover(model);
    await expect
      .poll(() => document.querySelector('[data-slot="tooltip-content"]')?.textContent ?? null)
      .toBe(modelName);
  });

  it("长参考图文件名截断后可悬停看全文，而不是只有「参考图 N」", async () => {
    const user = userEvent.setup();
    const filename = "a-very-long-reference-image-filename-that-needs-full-text-visible.png";
    stubIdentityTextWidth(filename);
    renderModal({
      ...TASK_DETAIL_BASE,
      type: "I2I",
      referenceImages: [filename],
    });

    const name = screen.getByText(filename);
    expect(name.className).toContain("max-w-[calc(100%-1rem)]");
    expect(name.className).toContain("truncate");
    expect(name).not.toHaveAttribute("title");
    expect(screen.getByRole("button", { name: "查看大图：参考图 1" })).toBeTruthy();

    await user.hover(name);
    await expect
      .poll(() => document.querySelector('[data-slot="tooltip-content"]')?.textContent ?? null)
      .toBe(filename);
  });
});

/* D3 回归：原始 JSON 展示文本走缓存，展开/重渲后仍展示同一份格式化内容。 */
describe("HistoryDetailModal 原始 JSON 展示文本缓存（ISSUE #5227 D3）", () => {
  const DETAIL: TaskDetail = {
    ...TASK_DETAIL_BASE,
    params: { workflow: "wf-1", lora: "model.safetensors", seed: 42 },
  };

  function renderDetail() {
    return render(
      <ToastProvider>
        <HistoryDetailModal
          detail={DETAIL}
          detailId={DETAIL.id}
          detailLoading={false}
          modeContracts={null}
          onClose={vi.fn()}
          workflowIO={{}}
        />
      </ToastProvider>,
    );
  }

  it("展开原始 JSON 后重渲，展示的仍是同一份格式化文本", () => {
    const { rerender } = renderDetail();
    const trigger = screen.getByText(/原始 JSON/);
    trigger.click();
    const before = screen.getByText(/"lora"/).textContent;
    expect(before).toContain("model.safetensors");
    rerender(
      <ToastProvider>
        <HistoryDetailModal
          detail={DETAIL}
          detailId={DETAIL.id}
          detailLoading={false}
          modeContracts={null}
          onClose={vi.fn()}
          workflowIO={{}}
        />
      </ToastProvider>,
    );
    expect(screen.getByText(/"lora"/).textContent).toBe(before);
  });
});

describe("HistoryDetailModal 特效序列（#6613）", () => {
  const PRODUCT_IMAGE = {
    id: "img-1",
    taskId: "t-1",
    localPath: "/api/generated/t-1/sheet_0.png",
    mediaType: "image" as const,
    seed: null,
    width: 1024,
    height: 1024,
    isCover: false,
    sortIndex: 0,
    humanRating: null,
    isFavorite: false,
  };

  /* 2D 特效库把序列参数随任务落库（`params.sprite`）；历史这一侧此前只有一张
   * 静态网格图 —— 看不出它是序列，也没法逐帧。 */
  it("params.sprite ⇒ 产物区给出播放与逐帧入口", () => {
    renderModal({
      ...TASK_DETAIL_BASE,
      images: [PRODUCT_IMAGE],
      params: { sprite: { columns: 4, fps: 12, frames: 8, loop: true } },
    });
    expect(screen.getByText("第 1 / 8 帧")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "下一帧" }));
    expect(screen.getByText("第 2 / 8 帧")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "播放序列" }));
    expect(screen.getByRole("button", { name: "暂停序列" })).toBeInTheDocument();
  });

  it("没有该参数 / 形状不对 ⇒ 不出现播放入口（旧任务仍是普通图片）", () => {
    renderModal({ ...TASK_DETAIL_BASE, images: [PRODUCT_IMAGE], params: { prompt: "x" } });
    expect(screen.queryByRole("button", { name: "播放序列" })).toBeNull();
    cleanup();
    renderModal({
      ...TASK_DETAIL_BASE,
      images: [PRODUCT_IMAGE],
      params: { sprite: { columns: 5, fps: 12, frames: 8 } },
    });
    expect(screen.queryByRole("button", { name: "播放序列" })).toBeNull();
  });
});

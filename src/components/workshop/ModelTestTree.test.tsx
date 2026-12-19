// 页面树的视图行为（ISSUE #4952）：用途 / 模式 / 模型在左栏就地成树，
// 布局切换、叶子选中回填三态、选中态与生成中徽标、布局偏好本地持久化。
// 树构建的纯函数口径另见 model-test-tree.test.ts；本文件判交互，不判取数。
import { readFileSync } from "node:fs";

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ModelTestTree } from "./ModelTestTree";
import type { ModelTreeEntry } from "./model-test-tree";

const entries: Array<ModelTreeEntry> = [
  {
    kind: "image",
    label: "z-image",
    local: true,
    mode: "T2I",
    modelName: "z-image",
    source: "disk",
    value: "wf::1",
  },
  {
    kind: "image",
    label: "z-image",
    local: true,
    mode: "I2I",
    modelName: "z-image",
    source: "official",
    value: "wf::2",
  },
  {
    kind: "image",
    label: "z-image",
    local: true,
    mode: "T2I",
    modelName: "z-image",
    source: "cloud",
    value: "wf::3",
  },
  {
    kind: "image",
    label: "agnes-image",
    local: false,
    mode: "T2I",
    modelName: "agnes-image",
    source: "remote",
    value: "agnes",
  },
  {
    kind: "image",
    label: "dual-model",
    local: false,
    mode: "T2I",
    modelName: "dual-model",
    source: "remote",
    value: "dual",
  },
  {
    kind: "image",
    label: "dual-model",
    local: false,
    mode: "I2I",
    modelName: "dual-model",
    source: "remote",
    value: "dual",
  },
  {
    kind: "video",
    label: "nova-video",
    local: false,
    mode: "T2V",
    modelName: "nova-video",
    source: "remote",
    value: "nova",
  },
  {
    kind: "chat",
    label: "minimax_h3",
    local: true,
    mode: "",
    modelName: "minimax_h3",
    source: "local",
    value: "minimax_h3",
  },
];

function renderTree(over: Partial<Parameters<typeof ModelTestTree>[0]> = {}) {
  const onSelect = vi.fn();
  render(
    <ModelTestTree
      currentKind="image"
      currentMode="T2I"
      entries={entries}
      generatingModels={new Set<string>()}
      loading={false}
      onSelect={onSelect}
      selectedValue=""
      {...over}
    />,
  );
  return { onSelect };
}

beforeEach(() => {
  window.localStorage.clear();
});
afterEach(cleanup);

describe("ModelTestTree", () => {
  it("默认是页面上的树：用途 → 模式 → 模型就地可见，点叶子回填三态", async () => {
    const { onSelect } = renderTree();
    /* 三个用途组 + 图片下的模式组（对话没有模式层，叶直接挂）。 */
    expect(document.querySelector('[data-tree-key="kind:image"]')).not.toBeNull();
    expect(document.querySelector('[data-tree-key="kind:video"]')).not.toBeNull();
    expect(document.querySelector('[data-tree-key="kind:chat"]')).not.toBeNull();
    expect(screen.getByText("文生图")).toBeInTheDocument();
    expect(screen.getByText("图像编辑")).toBeInTheDocument();
    /* 不再有「选择要测试的模型…」下拉触发器：树就在页面上。 */
    expect(screen.queryByRole("button", { name: "选择要测试的模型" })).toBeNull();

    const diskLeaf = document.querySelector('[data-model-value="wf::1"]');
    if (diskLeaf === null) {
      throw new Error("找不到磁盘来源叶子");
    }
    await userEvent.setup().click(diskLeaf);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith("image", "T2I", "wf::1");
    /* 叶子只显示模型名与来源，不显示工作流名；点完树仍在页面上。
     * 点过一次 = 进了「最近使用」（#6361 拆页签 / #6440 定口径）：「模型」页签
     * 照旧列它 —— 按条目摘除会让整个用途分组静默消失；它同时也在「最近使用」里。 */
    expect(document.querySelector('[data-model-value="wf::1"]')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("radio", { name: /^最近使用/ }));
    expect(document.querySelector('[data-model-value="wf::1"]')).toBeInTheDocument();
    expect(screen.queryByText(/工作流A|工作流B/)).toBeNull();
  });

  it("按来源布局：磁盘 / 官方 / 云端 / 远端 / 本地 → 用途 → 模式 → 模型", async () => {
    const { onSelect } = renderTree({ currentMode: "T2I" });
    await userEvent.setup().click(screen.getByRole("radio", { name: "按来源" }));

    for (const source of ["disk", "official", "cloud", "remote", "local"]) {
      expect(document.querySelector(`[data-tree-key="source:${source}"]`)).not.toBeNull();
    }
    expect(document.querySelector('[data-tree-key="source:disk:kind:image"]')).not.toBeNull();
    expect(document.querySelector('[data-tree-key="source:remote:kind:video"]')).not.toBeNull();
    expect(document.querySelector('[data-tree-key="source:remote:kind:image:I2I"]')).not.toBeNull();

    /* dual 配了 T2I / I2I：每个模式组各列一次，同组内同取值不重复。 */
    expect(screen.getAllByRole("radio", { name: /dual-model/ })).toHaveLength(2);

    /* 点图像编辑组里的 dual，回填叶子自己的模式，不受当前页 T2I 影响。 */
    const i2iLeaf = document.querySelectorAll('[data-model-value="dual"]')[1];
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    if (i2iLeaf === null || i2iLeaf === undefined) {
      throw new Error("来源布局里找不到图像编辑模式下的 dual 叶子");
    }
    await userEvent.setup().click(i2iLeaf);
    expect(onSelect).toHaveBeenCalledWith("image", "I2I", "dual");
  });

  it("按模型布局：模型 → 模式 → 来源(叶)，同模式多来源都保留（#6503）", async () => {
    const { onSelect } = renderTree();
    await userEvent.setup().click(screen.getByRole("radio", { name: "按模型" }));

    expect(document.querySelector('[data-tree-key="model:z-image"]')).not.toBeNull();
    expect(document.querySelector('[data-tree-key="model:z-image:T2I"]')).not.toBeNull();
    expect(document.querySelector('[data-tree-key="model:z-image:I2I"]')).not.toBeNull();

    /* #6503：来源收成直达叶（标签 = 来源名），不再在其下挂一片重复模型名的叶子。 */
    const officialLeaf = document.querySelector('[data-model-value="wf::2"]');
    if (officialLeaf === null) {
      throw new Error("模型布局里找不到官方来源叶子");
    }
    expect(officialLeaf.textContent).toContain("官方");
    expect(officialLeaf.textContent).not.toContain("z-image");
    expect(screen.queryByText(/工作流A|工作流B/)).toBeNull();

    await userEvent.setup().click(officialLeaf);
    expect(onSelect).toHaveBeenCalledWith("image", "I2I", "wf::2");
  });

  it("按用途：来源折成叶时行内不再重复挂来源徽标（#6503）", () => {
    renderTree();
    const diskLeaf = document.querySelector('[data-model-value="wf::1"]');
    if (diskLeaf === null) {
      throw new Error("按用途布局里找不到磁盘来源叶");
    }
    /* 叶子标签已是「磁盘」，徽标抑制后整行只出现一次「磁盘」。 */
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    expect((diskLeaf.textContent ?? "").trim()).toBe("磁盘");
  });

  it("按来源：模型收成直达叶、来源已由顶层分组承担，行内不再挂来源徽标（#6503）", async () => {
    renderTree();
    await userEvent.setup().click(screen.getByRole("radio", { name: "按来源" }));
    const diskModelLeaf = document.querySelector('[data-model-value="wf::1"]');
    if (diskModelLeaf === null) {
      throw new Error("按来源布局里找不到 z-image 模型叶");
    }
    expect(diskModelLeaf.textContent).toContain("z-image");
    expect(diskModelLeaf.textContent).not.toContain("磁盘");
  });

  it("跨用途选中：图片页里点对话模型，整条切到对话", async () => {
    const { onSelect } = renderTree({ currentKind: "image", currentMode: "T2I" });
    await userEvent.setup().click(screen.getByRole("radio", { name: /minimax_h3/ }));
    expect(onSelect).toHaveBeenCalledWith("chat", "", "minimax_h3");
  });

  it("选中态与生成中徽标：叶子亮 aria-checked，用途 / 模式组带不同取值计数徽标", () => {
    renderTree({
      currentKind: "image",
      currentMode: "T2I",
      generatingModels: new Set(["agnes"]),
      selectedValue: "agnes",
    });
    /* 按用途布局里来源收成可点叶（#5896），叶的可访问名是来源名「远端」，
     * 身份锚仍用稳定的 data-model-value。 */
    const agnesLeaf = document.querySelector('[data-model-value="agnes"]');
    expect(agnesLeaf?.getAttribute("aria-checked")).toBe("true");
    const otherLeaf = document.querySelector('[data-model-value="wf::1"]');
    expect(otherLeaf?.getAttribute("aria-checked")).toBe("false");

    /* 用途 / 模式 / 模型三层各有一枚「生成中」圆点徽标（数量 1，同一取值按组去重）；
     * 可见只剩圆点 + 数字，「生成中」三字收进 aria-label（本轮）。单来源收成叶子
     * （#5896），不再多一枚分组徽标。 */
    expect(screen.getAllByLabelText("1 个生成中")).toHaveLength(3);
  });

  it("计数口径：用途/模式组按模型名去重，模型名级不显示计数（#5712 / 本轮）", () => {
    renderTree();
    const textOf = (key: string) =>
      document.querySelector(`[data-tree-key="${key}"]`)?.textContent ?? "";
    /* 图片用途 = z-image / agnes-image / dual-model 三个模型（z-image 的三份
     * 来源副本不重复计数）；T2I 模式同样是这三个模型。 */
    expect(textOf("kind:image")).toContain("3 模型");
    expect(textOf("kind:image:T2I")).toContain("3 模型");
    /* 模型名级不再显示计数（本轮）：模型名占的空间有限、且它本就代表一个模型，
     * 「N 模型」是冗余 —— 这一层分组头里不应出现「模型」字样。 */
    expect(textOf("kind:image:T2I:model:z-image")).not.toContain("模型");
    expect(document.querySelectorAll('[data-model-value="wf::1"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-model-value="wf::3"]')).toHaveLength(1);
  });

  it("按来源布局：来源目录数工作流，其下用途组数模型（#5712）", async () => {
    renderTree();
    await userEvent.setup().click(screen.getByRole("radio", { name: "按来源" }));
    const textOf = (key: string) =>
      document.querySelector(`[data-tree-key="${key}"]`)?.textContent ?? "";
    expect(textOf("source:disk")).toContain("1 工作流");
    expect(textOf("source:disk:kind:image")).toContain("1 模型");
    /* 远端来源里是 API 模型：agnes + dual + nova（dual 的两模式只算一个）。 */
    expect(textOf("source:remote")).toContain("3 模型");
  });

  it("布局偏好写入本地存储，重挂后恢复", async () => {
    renderTree();
    await userEvent.setup().click(screen.getByRole("radio", { name: "按来源" }));
    expect(window.localStorage.getItem("comfyapp:model-test:tree-layout")).toBe("source");

    cleanup();
    renderTree();
    expect(document.querySelector('[data-tree-key="source:disk"]')).not.toBeNull();
    expect(document.querySelector('[data-tree-key="source:disk:kind:image"]')).not.toBeNull();
  });

  it("取数中显示骨架屏", () => {
    renderTree({ loading: true });
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("没有候选时给可读空态", () => {
    renderTree({ entries: [] });
    expect(screen.getByText(/还没有可测的模型/)).toBeInTheDocument();
  });
});

/* ISSUE #5622（沿用 #4997 的静态栏口径）：左栏不再是滚动容器，所以树容器也
 * **不自建滚动** —— 自建的 `overflow-y-auto` 在当前布局里高度 = 内容高、并不滚动，
 * 只会给吸顶分组头造一个不动的 scrollport（标签永远钉不住）。滚动交给页面那一层。 */
describe("树容器不自建滚动（ISSUE #4997 静态栏口径 / #5622）", () => {
  it("容器没有 overflow-y-auto / min-h-0 / flex-1：滚动发生在页面那一层", () => {
    renderTree();
    const container = document.querySelector('[aria-label="用途 / 模式 / 模型树"]');
    expect(container).not.toBeNull();
    const cls = container?.className ?? "";
    expect(cls).not.toContain("overflow-y-auto");
    expect(cls).not.toContain("min-h-0");
    expect(cls).not.toContain("flex-1");
    expect(cls).not.toContain("max-h-");
  });
});

/* ISSUE #5622：某一级分组下的条目较多时，滚下去之后仍要读得出屏幕最上方那片
 * 项目属于哪个用途 / 哪个模式 —— 分级头（一级 / 二级）吸顶，二级叠在一级下沿。 */
describe("分组头吸顶（ISSUE #5622）", () => {
  it("一级 / 二级分组头是 sticky，二级的 top 正好是一级的高度", () => {
    renderTree();
    const triggerOf = (key: string): Element => {
      const anchor = document.querySelector(`[data-tree-key="${key}"]`);
      const trigger = anchor?.closest('[data-slot="disclosure-trigger"]');
      if (trigger === null || trigger === undefined) {
        throw new Error(`找不到 ${key} 的分组头`);
      }
      return trigger;
    };
    const first = triggerOf("kind:image");
    const second = triggerOf("kind:image:T2I");

    expect(first.className).toContain("sticky");
    expect(first.className).toContain("top-0");
    expect(second.className).toContain("sticky");
    expect(second.className).toContain("top-8");
    /* 底色得跟自己所在卡片一致，否则滚过去的行会从标签下面透出来。 */
    expect(first.className).toContain("bg-surface");
  });

  it("叶子行不吸顶（只有分组头钉住）", () => {
    renderTree();
    /* 按用途布局里来源收成叶（#5896），身份锚用 data-model-value。 */
    const leaf = document.querySelector('[data-model-value="agnes"]');
    expect(leaf?.className).not.toContain("sticky");
  });
});

/* 左栏 aside 的高度契约（#6528 取代 ISSUE #4997 的「静态栏」口径）：xl 三栏各自
 * 封顶在显示区高度、栏内滚动（与中/右栏的 #4983 / #4991 同口径），所以 aside 现在
 * **带** max-h + overflow-y-auto。仍不许回流的是「吸顶」与「用 h-fit 把高度交还给内容」
 * —— 那两种会让三栏底部重新错位。#6528 之前这条钉的是「不设 max-h / 不内部滚动」。 */
/* ISSUE #5082：模型名是密集列表行，叶子用 11px 具名档（text-2xs）——
 * 14px 默认档会把「MiniMax H3 Image」这类长名字截成省略号。 */
describe("叶子模型名的字号契约（ISSUE #5082）", () => {
  it("模型名走密集列表行档位，不用字面 px，也不放大到正文档", () => {
    renderTree();
    /* 身份锚用 data-model-value；来源收成叶后显示的是来源名（#5896），
     * 字号契约仍锁在叶子的文本 span 上。 */
    const leaf = document.querySelector('[data-model-value="agnes"]');
    const label = leaf?.querySelector("span") ?? null;
    expect(label).not.toBeNull();
    const cls = label?.className ?? "";
    expect(cls).toContain("text-2xs");
    expect(cls).not.toMatch(/text-\[\d+px\]/);
    expect(cls).not.toContain("text-sm");
    expect(cls).not.toContain("text-base");
  });
});

describe("左栏 aside 的封顶滚动契约（#6528 取代 ISSUE #4997）", () => {
  it("aside 与中/右栏同口径封顶滚动，且不吸顶、不用 h-fit 交还高度", () => {
    /* happy-dom 里 import.meta.url 不是 file:// 协议，改按 cwd 相对路径读源码
     * （vitest 的 cwd = 仓库根）。 */
    const source = readFileSync("src/components/workshop/ModelTestView.tsx", "utf8");
    const asideClass = /<aside\s+className="(?<aside>[^"]+)"/.exec(source)?.groups?.aside ?? "";
    /* 中/右栏那两件的同一条串（#4983 / #4991），三栏必须逐字一致 —— 任一侧改口径
     * 都会让底部重新错位，所以这里钉的是字面串而不是「有没有 max-h」。 */
    expect(asideClass).toContain("xl:max-h-[calc(100dvh-96px)]");
    expect(asideClass).toContain("xl:overflow-y-auto");
    expect(asideClass).not.toContain("sticky");
    expect(asideClass).not.toContain("h-fit");
    /* 宽屏下的定宽仍在。 */
    expect(asideClass).toContain("xl:w-64");
  });
});

/* 搜索 / 收藏 / 最近使用（#5717）：即时过滤、置顶分组与本地持久化。 */
describe("模型树搜索与常用模型（#5717）", () => {
  const FAVORITES_KEY = "comfyapp:model-test:tree-favorites";
  const RECENT_KEY = "comfyapp:model-test:tree-recent";

  it("输入模型名片段只显示命中模型与必要路径；无命中给可读空态", () => {
    renderTree();
    const search = screen.getByLabelText("搜索模型");
    fireEvent.change(search, { target: { value: "agnes" } });
    expect(document.querySelector('[data-model-value="agnes"]')).not.toBeNull();
    expect(document.querySelector('[data-model-value="wf::1"]')).toBeNull();

    fireEvent.change(search, { target: { value: "不存在" } });
    expect(screen.getByText(/没有匹配的模型/)).toBeInTheDocument();
  });

  it("收藏当前模型：写入本地存储，「模型」页签仍列它，「收藏」页签里也在，重挂仍保留", async () => {
    renderTree({ currentKind: "image", currentMode: "T2I", selectedValue: "agnes" });
    fireEvent.click(screen.getByRole("button", { name: "收藏当前模型" }));
    expect(window.localStorage.getItem(FAVORITES_KEY)).toContain("agnes-image");
    /* 收藏不把它从「模型」页签里摘走（#6440）：摘走会让整个用途分组静默消失。 */
    expect(document.querySelectorAll('[data-model-value="agnes"]')).toHaveLength(1);

    await userEvent.setup().click(screen.getByRole("radio", { name: /^收藏/ }));
    expect(document.querySelector('[data-model-value="agnes"]')).not.toBeNull();

    cleanup();
    renderTree({ currentKind: "image", currentMode: "T2I", selectedValue: "agnes" });
    expect(screen.getByRole("button", { name: "取消收藏当前模型" })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("radio", { name: /^收藏/ }));
    expect(document.querySelector('[data-model-value="agnes"]')).not.toBeNull();
  });

  it("最近使用按真实选择更新、独占一个页签，并可清除", async () => {
    renderTree();
    const diskLeaf = document.querySelector('[data-model-value="wf::1"]');
    if (diskLeaf === null) {
      throw new Error("找不到磁盘来源叶子");
    }
    await userEvent.setup().click(diskLeaf);
    expect(window.localStorage.getItem(RECENT_KEY)).toContain("z-image");

    /* 「模型」页签里照旧有它（#6440）：置顶页签是子集视图，不是从主列里搬走。 */
    expect(document.querySelectorAll('[data-model-value="wf::1"]')).toHaveLength(1);

    await userEvent.setup().click(screen.getByRole("radio", { name: /^最近使用/ }));
    expect(document.querySelectorAll('[data-model-value="wf::1"]')).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "清除最近使用" }));
    expect(window.localStorage.getItem(RECENT_KEY)).toBe("[]");
    expect(screen.getByText(/还没有最近用过的模型/)).toBeInTheDocument();
  });
});

/* ISSUE #6361：最近使用多了以后，原来「置顶组 + 完整树」的排法让每一项显示
 * 两遍，而且整列太长。改成三个视图页签（模型 / 最近使用 / 收藏）。
 * ISSUE #6440 定口径：页签是**互斥视图**而不是互斥集合 —— 「模型」列全部条目，
 * 「最近使用 / 收藏」各列自己的子集；曾经为此把置顶项从「模型」里摘走，导致
 * 一个用途的全部条目都在最近使用时整组静默消失。 */
describe("最近使用 / 收藏独占页签（#6361）", () => {
  const RECENT_KEY = "comfyapp:model-test:tree-recent";
  const FAVORITES_KEY = "comfyapp:model-test:tree-favorites";
  const VIEW_KEY = "comfyapp:model-test:tree-view";

  it("三个页签在场，默认停在「模型」页签", () => {
    renderTree();
    expect(screen.getByRole("radio", { name: "模型" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: /^最近使用/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /^收藏/ })).toBeInTheDocument();
    expect(window.localStorage.getItem(VIEW_KEY)).toBeNull();
  });

  it("「模型」页签列全部条目，同一模型在树里只出现一次（置顶组不叠在同一棵树上）", async () => {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(["z-image"]));
    renderTree();
    /* #6440：置顶不摘走主列的条目 —— 摘走会让整个用途分组静默消失。 */
    expect(document.querySelectorAll('[data-model-value="wf::1"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-model-value="wf::2"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-model-value="wf::3"]')).toHaveLength(1);
    /* 一份来源 = 一片叶：z-image 的三个来源副本各自一片，不因为进了最近使用
       就在同一棵树上再多叠一层（#5717 的病根）。 */
    const treeBox = screen.getByRole("radiogroup", { name: "用途 / 模式 / 模型树" });
    expect(within(treeBox).queryByText("最近使用", { exact: true })).toBeNull();

    await userEvent.setup().click(screen.getByRole("radio", { name: /^最近使用/ }));
    /* 页签里按当前布局成树：z-image 的三份来源副本各一片叶，互不重复。 */
    expect(document.querySelectorAll('[data-model-value="wf::1"]')).toHaveLength(1);
    expect(document.querySelector('[data-model-value="agnes"]')).toBeNull();
    /* 最近使用只呈现为**一层**分组头（buildPinnedTree 的那层），页签上的
       「最近使用」不是树节点；旧的 #5717 排法会在完整树里再叠一层同名分组
       且每条重复一遍 —— 树里出现两层才是回归。 */
    expect(within(treeBox).getAllByText("最近使用", { exact: true })).toHaveLength(1);
    expect(within(treeBox).queryByText("模型", { exact: true })).toBeNull();
  });

  it("某用途的全部条目都在最近使用时，「模型」页签里该用途分组仍在（#6440 现场）", () => {
    /* 现场：两条图片工作流恰好都在「最近使用」里，主列只剩「对话」——
       用户读成「图片模型没了」，而搜 flux 又能搜到。 */
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(["z-image", "agnes-image"]));
    renderTree();
    const treeBox = screen.getByRole("radiogroup", { name: "用途 / 模式 / 模型树" });
    expect(within(treeBox).getByText("图片", { exact: true })).toBeInTheDocument();
    expect(within(treeBox).getByText("对话", { exact: true })).toBeInTheDocument();
  });

  it("页签计数 = 不同模型名数；收藏优先，收藏过的不再重复进最近使用", async () => {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(["z-image", "agnes-image"]));
    window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(["agnes-image"]));
    renderTree();
    expect(screen.getByRole("radio", { name: /^最近使用/ }).textContent).toBe("最近使用 1");
    expect(screen.getByRole("radio", { name: /^收藏/ }).textContent).toBe("收藏 1");

    /* 收藏页签里是 agnes-image，最近使用里只有 z-image。 */
    await userEvent.setup().click(screen.getByRole("radio", { name: /^收藏/ }));
    expect(document.querySelector('[data-model-value="agnes"]')).not.toBeNull();
    await userEvent.setup().click(screen.getByRole("radio", { name: /^最近使用/ }));
    expect(document.querySelector('[data-model-value="agnes"]')).toBeNull();
    expect(document.querySelector('[data-model-value="wf::1"]')).not.toBeNull();
  });

  it("页签偏好写入本地存储，重挂后恢复", async () => {
    renderTree();
    await userEvent.setup().click(screen.getByRole("radio", { name: /^最近使用/ }));
    expect(window.localStorage.getItem(VIEW_KEY)).toBe("recent");

    cleanup();
    renderTree();
    expect(screen.getByRole("radio", { name: /^最近使用/ }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(screen.getByText(/还没有最近用过的模型/)).toBeInTheDocument();
  });

  it("搜索与当前页签无关：搜索始终落在完整树上", async () => {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(["z-image"]));
    renderTree();
    await userEvent.setup().click(screen.getByRole("radio", { name: /^最近使用/ }));
    fireEvent.change(screen.getByLabelText("搜索模型"), { target: { value: "agnes" } });
    expect(document.querySelector('[data-model-value="agnes"]')).not.toBeNull();
  });

  it("「清除最近使用」只在最近使用页签里出现", async () => {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(["z-image"]));
    renderTree();
    expect(screen.queryByRole("button", { name: "清除最近使用" })).toBeNull();
    await userEvent.setup().click(screen.getByRole("radio", { name: /^最近使用/ }));
    expect(screen.getByRole("button", { name: "清除最近使用" })).toBeInTheDocument();
  });

  it("空页签给各自的空态文案", async () => {
    renderTree();
    await userEvent.setup().click(screen.getByRole("radio", { name: /^收藏/ }));
    expect(screen.getByText(/还没有收藏/)).toBeInTheDocument();
  });

  it("最近使用的叶子点选仍回填三态并更新最近使用", async () => {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(["z-image"]));
    const { onSelect } = renderTree();
    await userEvent.setup().click(screen.getByRole("radio", { name: /^最近使用/ }));
    const leaf = document.querySelector('[data-model-value="wf::2"]');
    if (leaf === null) {
      throw new Error("最近使用页签里找不到官方来源叶子");
    }
    await userEvent.setup().click(leaf);
    expect(onSelect).toHaveBeenCalledWith("image", "I2I", "wf::2");
  });
});

/* APG Radio Group（#5714）：整棵树只有一个 Tab 停点（选中叶子），方向键在
 * 可见叶子之间移动并同时选中；Home / End 到首尾，Up / Left 反向。 */
describe("单选组键盘契约（#5714）", () => {
  const treeGroup = () => screen.getByRole("radiogroup", { name: "用途 / 模式 / 模型树" });
  const leaves = () => within(treeGroup()).getAllByRole("radio");

  it("只有当前选中叶子进 Tab 顺序；无选中时第一片可见叶子兜底", () => {
    renderTree();
    const radios = leaves();
    expect(radios[0]?.tabIndex).toBe(0);
    expect(radios.slice(1).every((radio) => radio.tabIndex === -1)).toBe(true);

    cleanup();
    renderTree({ currentKind: "image", currentMode: "T2I", selectedValue: "agnes" });
    const selectedRadios = leaves();
    const agnes = document.querySelector('[data-model-value="agnes"]');
    expect(agnes?.getAttribute("tabindex")).toBe("0");
    expect(selectedRadios.filter((radio) => radio.tabIndex === 0)).toHaveLength(1);
    expect(selectedRadios.filter((radio) => radio.tabIndex === -1)).toHaveLength(
      selectedRadios.length - 1,
    );
  });

  it("方向键移动焦点并同时选中；Home / End 到首尾，反向键回绕", () => {
    const { onSelect } = renderTree();
    const radios = leaves();
    const first = radios[0];
    const second = radios[1];
    if (first === undefined || second === undefined) {
      throw new Error("树里至少要有两片叶子");
    }
    const last = radios.at(-1);
    if (last === undefined) {
      throw new Error("树里没有叶子");
    }
    onSelect.mockClear();
    first.focus();

    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(second);
    expect(onSelect).toHaveBeenCalledWith("image", "T2I", second.dataset.modelValue);

    fireEvent.keyDown(second, { key: "ArrowUp" });
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(first, { key: "ArrowUp" });
    expect(document.activeElement).toBe(last);

    fireEvent.keyDown(last, { key: "Home" });
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(first, { key: "End" });
    expect(document.activeElement).toBe(last);

    /* 非方向键不拦：Tab 仍按 roving tabindex 离开树。 */
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(last);
  });
});

/* ISSUE #6534：左栏新增「来源 / 用途」多选筛选，只显示勾选集合，默认全勾。 */
describe("ModelTestTree 多选筛选", () => {
  it("渲染两枚筛选下拉，且同处一行容器（#6566）", () => {
    renderTree();
    const row = screen.getByTestId("model-test-facet-row");
    expect(within(row).getByRole("button", { name: "按来源筛选模型" })).toBeTruthy();
    expect(within(row).getByRole("button", { name: "按用途筛选模型" })).toBeTruthy();
  });

  it("用途取消「视频」→ 视频候选从树里消失，触发器显示「已选 N 项」", () => {
    renderTree();
    // 默认全勾：视频叶可见。
    expect(screen.getByText("nova-video")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "按用途筛选模型" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /视频/ }));

    expect(screen.queryByText("nova-video")).toBeNull();
    // 图片候选仍在。
    expect(screen.getAllByText("z-image").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "按用途筛选模型" })).toHaveTextContent("已选 2 项");
  });

  it("来源取消「远端」→ 远端候选消失", () => {
    renderTree();
    fireEvent.click(screen.getByRole("button", { name: "按来源筛选模型" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /远端/ }));
    // agnes-image / dual-model / nova-video 都是 remote 来源 → 隐藏；磁盘/官方/云端的 z-image 变体仍在。
    expect(screen.queryByText("agnes-image")).toBeNull();
    expect(screen.getAllByText("z-image").length).toBeGreaterThan(0);
  });

  it("筛选偏好落盘，重开后恢复（默认全勾不写脏）", () => {
    renderTree();
    fireEvent.click(screen.getByRole("button", { name: "按用途筛选模型" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /视频/ }));
    const stored = window.localStorage.getItem("comfyapp:model-test:tree-facets");
    expect(stored).toContain('"image"');
    expect(stored).toContain('"chat"');
    expect(stored).not.toContain('"video"');
  });
});

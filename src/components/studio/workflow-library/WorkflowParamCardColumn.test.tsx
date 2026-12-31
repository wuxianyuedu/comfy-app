/* 工作流库「画布节点」的只读对外参数卡片列 + 宿主卡片行尾徽标 —— ISSUE #355
 *
 * 库里要看得见「对外参数」，但它不是画布节点：卡片列与宿主卡片并排，卡片说
 * 「这个对外参数由哪些端口组成」，表单行尾的徽标说「这一行属于哪个对外参数」。
 * jsdom 里只断言两处的「有无」与文案，不断言像素。 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";

import type { WorkflowIOMap } from "~/components/studio/workflow/workflow-io";
import { TooltipProvider } from "~/components/ui/tooltip";
import {
  buildParamEntries,
  sizeSubLabel,
  SIZE_SUB_IDS,
} from "~/lib/workflow/workflow-param-mapping";
import { WorkflowParamCardColumn } from "./WorkflowParamCardColumn";
import { ParamOwnerTag } from "./ParamOwnerTag";

afterEach(cleanup);

/* `Hint` 的浮层要 `TooltipProvider`（应用里挂在根布局上）。 */
const wrap = (ui: ReactNode) => <TooltipProvider delay={0}>{ui}</TooltipProvider>;

const io: WorkflowIOMap = {
  "9::widget::text": {
    direction: "input",
    kind: "widget",
    nodeId: "9",
    nodeTitle: "Text to Image",
    name: "positive_prompt",
    label: "提示词",
    type: "STRING",
    defaultValue: "3只小猫在喝山泉，一张足够长的描述词用于判定为提示词口",
  },
  "5::widget::height": {
    direction: "input",
    kind: "widget",
    nodeId: "5",
    nodeTitle: "分辨率选择器",
    name: "height",
    label: "高度",
    type: "INT",
    defaultValue: 1024,
  },
};

const entries = buildParamEntries(io);

/** 首尾帧图生视频的 IO：带两张 IMAGE 口，用于验证图片卡上的尺寸来源开关。 */
const imageIo: WorkflowIOMap = {
  ...io,
  "7::widget::image": {
    direction: "input",
    kind: "widget",
    nodeId: "7",
    nodeTitle: "图像输入",
    name: "image",
    label: "首帧图片",
    type: "IMAGE",
    defaultValue: "",
  },
  "7::widget::image_1": {
    direction: "input",
    kind: "widget",
    nodeId: "7",
    nodeTitle: "图像输入",
    name: "image_1",
    label: "尾帧图片",
    type: "IMAGE",
    defaultValue: "",
  },
};
const imageEntries = buildParamEntries(imageIo, { mode: "FLF2VA" });

/** 卡片本体（「作为视频尺寸」开关 / 来源说明都在卡片内部）。 */
function cardGroup(container: HTMLElement, entryId: string): HTMLElement {
  const card = container.querySelector<HTMLElement>(`[data-testid="param-node-${entryId}"]`);
  if (!card) {
    throw new Error(`找不到卡片 ${entryId}`);
  }
  return card;
}

/** 尺寸的子口按形态连到同名的那一行（真实工作流就是一条形态一行）。 */
const SIZE_PIN_NAME: Record<string, string> = {
  "size-width": "width",
  "size-height": "height",
  "size-aspect": "aspect_ratio",
  "size-megapixels": "megapixels",
};

/** 作者画过的线（尺寸按形态连、其余连第一个候选）—— 落点只由作者画的线决定，
 *  没有线就是「未配置」，所以这里必须显式给（不再是自动判定）。 */
function wiredFor(list: Array<{ id: string; pins: Array<{ ioKey: string; name: string }> }>) {
  const out: Record<string, string> = {};
  for (const entry of list) {
    const pin = entry.pins.find((item) => item.name === SIZE_PIN_NAME[entry.id]) ?? entry.pins[0];
    if (pin) {
      out[entry.id] = pin.ioKey;
    }
  }
  return out;
}

describe("WorkflowParamCardColumn", () => {
  it("首帧图卡上的「作为视频尺寸」开关打开：尺寸卡置灰、只显示「使用首帧图尺寸」，关闭回调", async () => {
    const onSizeSourceChange = vi.fn();
    const { container } = render(
      wrap(
        <WorkflowParamCardColumn
          canWire
          entries={imageEntries}
          io={imageIo}
          onSizeSourceChange={onSizeSourceChange}
          resolved={wiredFor(imageEntries)}
          sizeSource="first-frame"
        />,
      ),
    );
    const firstFrameGroup = cardGroup(container, "first-frame");
    const lastFrameGroup = cardGroup(container, "last-frame");
    const firstToggle = within(firstFrameGroup).getByRole("switch");
    expect(within(firstFrameGroup).getByText("作为视频尺寸")).toBeTruthy();
    expect(firstToggle.getAttribute("aria-checked")).toBe("true");
    expect(within(lastFrameGroup).getByRole("switch").getAttribute("aria-checked")).toBe("false");

    /* 尺寸卡无效：整卡置灰、下方只有只读说明（不再放开关与端点）。 */
    const sizeCard = container.querySelector<HTMLElement>('[data-testid="param-node-size"]')!;
    expect(sizeCard.dataset["dimmed"]).toBe("true");
    expect(within(cardGroup(container, "size")).queryByRole("switch")).toBeNull();
    expect(within(cardGroup(container, "size")).getByText("使用首帧图尺寸")).toBeTruthy();

    await userEvent.click(firstToggle);
    expect(onSizeSourceChange.mock.calls[0]?.[0]).toBeNull();
  });

  it("尺寸来源是尾帧图：仅尾帧开关点亮，尺寸卡说明「使用尾帧图尺寸」", () => {
    const { container } = render(
      wrap(
        <WorkflowParamCardColumn
          canWire
          entries={imageEntries}
          io={imageIo}
          onSizeSourceChange={vi.fn()}
          resolved={wiredFor(imageEntries)}
          sizeSource="last-frame"
        />,
      ),
    );
    expect(
      within(cardGroup(container, "first-frame")).getByRole("switch").getAttribute("aria-checked"),
    ).toBe("false");
    expect(
      within(cardGroup(container, "last-frame")).getByRole("switch").getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      container.querySelector<HTMLElement>('[data-testid="param-node-size"]')!.dataset["dimmed"],
    ).toBe("true");
    expect(within(cardGroup(container, "size")).getByText("使用尾帧图尺寸")).toBeTruthy();
  });

  it("没有尺寸来源时：尺寸卡不置灰、不显示来源说明；打开图片开关写入该图片口", async () => {
    const onSizeSourceChange = vi.fn();
    const { container } = render(
      wrap(
        <WorkflowParamCardColumn
          canWire
          entries={imageEntries}
          io={imageIo}
          onSizeSourceChange={onSizeSourceChange}
          resolved={wiredFor(imageEntries)}
        />,
      ),
    );
    expect(
      container.querySelector<HTMLElement>('[data-testid="param-node-size"]')!.dataset["dimmed"],
    ).toBeUndefined();
    expect(within(cardGroup(container, "size")).queryByText(/^使用.*尺寸$/)).toBeNull();
    const firstToggle = within(cardGroup(container, "first-frame")).getByRole("switch");
    expect(firstToggle.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(firstToggle);
    expect(onSizeSourceChange.mock.calls[0]?.[0]).toBe("first-frame");
  });

  it("参考图卡开关打开写入 reference-image", async () => {
    const onSizeSourceChange = vi.fn();
    const refIo: WorkflowIOMap = {
      ...io,
      "7::widget::image_0": {
        direction: "input",
        kind: "widget",
        nodeId: "7",
        nodeTitle: "图像输入",
        name: "image_0",
        label: "image_0",
        type: "IMAGE",
        defaultValue: "",
      },
    };
    const refEntries = buildParamEntries(refIo, {
      mode: "I2I",
      contractIds: ["prompt", "reference-image", "size"],
    });
    const { container } = render(
      wrap(
        <WorkflowParamCardColumn
          canWire
          entries={refEntries}
          io={refIo}
          onSizeSourceChange={onSizeSourceChange}
          resolved={wiredFor(refEntries)}
          sizeSourceToggleLabel="作为图片尺寸"
        />,
      ),
    );
    const refGroup = cardGroup(container, "reference-image");
    expect(within(refGroup).getByText("作为图片尺寸")).toBeTruthy();
    const toggle = within(refGroup).getByRole("switch");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(toggle);
    expect(onSizeSourceChange.mock.calls[0]?.[0]).toBe("reference-image");
  });

  it("只读消费方不渲染图片卡上的尺寸来源开关", () => {
    const { container } = render(
      <WorkflowParamCardColumn
        entries={imageEntries}
        io={imageIo}
        resolved={wiredFor(imageEntries)}
      />,
    );
    expect(within(cardGroup(container, "first-frame")).queryByRole("switch")).toBeNull();
    expect(screen.queryByText("作为视频尺寸")).toBeNull();
  });

  it("每个对外参数一张卡片（尺寸的六行形态合成一张），卡片头是它的名字", () => {
    const { container } = render(
      <WorkflowParamCardColumn entries={entries} io={io} resolved={wiredFor(entries)} />,
    );
    for (const entry of entries) {
      /* 尺寸：六行形态共用一张卡（`param-node-size`），下面单独断言。 */
      if (SIZE_SUB_IDS.includes(entry.cls)) {
        continue;
      }
      const card = container.querySelector(`[data-testid="param-node-${entry.id}"]`);
      expect(card).toBeTruthy();
      /* 卡片头与端口行读的是同一个名字，所以按卡片作用域断言，不按全屏唯一文本查。 */
      expect(card!.textContent).toContain(entry.label);
    }
    /* 一张「尺寸」卡 + 卡内六行形态；六个子口不再各占一张卡。 */
    expect(container.querySelector('[data-testid="param-node-size"]')).toBeTruthy();
    for (const [index, form] of SIZE_SUB_IDS.entries()) {
      expect(screen.getByTestId(`param-node-out-size-${index}`).textContent).toContain(
        sizeSubLabel(form),
      );
    }
    for (const form of SIZE_SUB_IDS) {
      expect(screen.queryByTestId(`param-node-${form}`)).toBeNull();
    }
  });

  it("卡片头取契约口清单的展示名（与「工坊封装」页签同一份）—— ISSUE #596", () => {
    /* 同一张卡片在库里由「画布节点」页签与「工坊封装」页签各画一次，两处必须说
     * 同一句话：无条件读 entry.label 时，「尺寸」在一处带括号、另一处只有两个字。 */
    const withLabels = [
      { ...entries[0]!, label: "工作流里的端口名" },
      { ...entries[1]!, label: "另一个端口名" },
    ];
    render(
      <WorkflowParamCardColumn
        contractEntries={[
          { id: withLabels[0]!.id, label: "提示词" },
          {
            id: withLabels[1]!.id,
            label: "尺寸（比例 + 分辨率 / (百万像素 + 倍数)）",
          },
        ]}
        entries={withLabels}
        io={io}
        resolved={wiredFor(withLabels)}
      />,
    );
    /* 标题与端口行都用契约口清单的展示名；工作流里那个名字一处都不出现。 */
    expect(screen.getAllByText("提示词").length).toBeGreaterThan(0);
    expect(screen.getAllByText("尺寸（比例 + 分辨率 / (百万像素 + 倍数)）").length).toBeGreaterThan(
      0,
    );
    expect(screen.queryByText("工作流里的端口名")).toBeNull();
  });

  it("端口行只列端口本身，落点不再在行尾重复一遍（ISSUE #355 复审）", async () => {
    const user = userEvent.setup();
    const { container } = render(
      wrap(<WorkflowParamCardColumn entries={entries} io={io} resolved={wiredFor(entries)} />),
    );
    const promptCard = entries.find((entry) => entry.cls === "prompt")!;
    const card = container.querySelector(`[data-testid="param-node-${promptCard.id}"]`)!;
    expect(card.textContent).not.toContain("→ positive_prompt");
    /* 端口行只说「这个对外参数是什么、出去是什么类型」；**落到工作流的哪一行**
     *  退到行的 <Hint> 悬停说明里可查（`ioKey`）—— 行上不写工作流内部键。 */
    const row = screen.getByTestId(`param-node-out-${promptCard.id}-0`);
    expect(row.textContent).toContain("提示词");
    expect(row.textContent).toContain("STRING");
    expect(row.textContent).not.toContain("positive_prompt");
    expect(row).not.toHaveAttribute("title");
    await user.hover(row);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toBeInTheDocument();
    });
    expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toContain(
      "9::widget::text",
    );
  });

  it("端口行显示对外参数自己的名字，落点 pin 名只在 <Hint> 里可查", async () => {
    const user = userEvent.setup();
    render(
      wrap(<WorkflowParamCardColumn entries={entries} io={io} resolved={wiredFor(entries)} />),
    );
    /* 尺寸合成一张卡：行 = 形态（「尺寸 · 高度」）；ComfyUI 内部的 pin 名
     * （`height`）不落在行文字上，只作为「落到哪一行」的提示留在 <Hint> 里。 */
    const row = screen.getByTestId("param-node-out-size-1");
    expect(row.textContent).toContain("高度");
    expect(row.textContent).not.toContain("height");
    expect(row).not.toHaveAttribute("title");
    await user.hover(row);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toBeInTheDocument();
    });
    expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toContain(
      "height",
    );
  });

  it("卡片带**有类型**的输出端口（提示词 → STRING）—— ISSUE #355 复审", () => {
    render(<WorkflowParamCardColumn entries={entries} io={io} resolved={wiredFor(entries)} />);
    const promptCard = entries.find((entry) => entry.cls === "prompt")!;
    expect(screen.getByTestId(`param-node-out-type-${promptCard.id}-0`).textContent).toBe("STRING");
    /* 尺寸合成一张卡后，类型**恒为该形态自己的类型**、不随落点变（用户口径：
     *  「尺寸上是什么类型就显示什么类型，不要跟连接的参数类型变换」）——
     *  第 2 行是「尺寸 · 高度」，即使它连到 INT 的 height 那一格，也显示 FLOAT。 */
    expect(screen.getByTestId("param-node-out-type-size-1").textContent).toBe("FLOAT");
  });

  it("每张卡片右侧有一颗小圆点端点（可与宿主卡片上的参数相连）", () => {
    /* ISSUE #355 复审：卡片右侧此前是无属性的圆点甚至没有圆点，作者看不出
     * 「这个口能和节点上的哪一行连」。现在圆点画在它对应的**输出端口行**右沿，
     * 且**端点由消费方注入**（ISSUE #529 换成 React Flow 的 <Handle>）——
     * 卡片列只把槽位让出来。 */
    const { container } = render(
      <WorkflowParamCardColumn
        endpoint={(port) => (
          <span data-endpoint-handle={port.handleId} data-testid="probe-endpoint" />
        )}
        entries={entries}
        io={io}
        resolved={wiredFor(entries)}
      />,
    );
    const promptCard = entries.find((entry) => entry.cls === "prompt")!;
    /* 端点的 handle id = **条目 id**（一个口一颗点；同一个画布节点里天然唯一）。 */
    const dot = container.querySelector(`[data-endpoint-handle="prompt"]`);
    expect(dot).toBeTruthy();
    /* 端点必须落在输出端口行内（行是 absolute 的锚），而不是卡片上随便一处。 */
    const outputRow = screen.getByTestId(`param-node-out-${promptCard.id}-0`);
    expect(outputRow.contains(dot)).toBe(true);
  });

  it("两个节点各有一行同名 pin（`text`）时，同一张卡内的端点 id 不撞", () => {
    /* 用户口径：「提示词连不上 / 负向提示词拖不出线」。成因是同节点内 handle id
     *  重复：两张卡的候选都是那两行 `text`，而端点此前按**端口名**取 id ——
     *  React Flow 只认第一颗，第二颗拖着没反应。 */
    const dupIo: WorkflowIOMap = {
      "6::widget::text": {
        direction: "input",
        kind: "widget",
        nodeId: "6",
        name: "text",
        label: "正向",
        type: "STRING",
        defaultValue: "a",
      },
      "9::widget::text": {
        direction: "input",
        kind: "widget",
        nodeId: "9",
        name: "text",
        label: "负向",
        type: "STRING",
        defaultValue: "b",
      },
    };
    const dupEntries = buildParamEntries(dupIo, { mode: "T2I" });
    const { container } = render(
      <WorkflowParamCardColumn
        endpoint={(port) => <span data-endpoint-handle={port.handleId} />}
        entries={dupEntries}
        io={dupIo}
        resolved={{}}
      />,
    );
    for (const cardId of ["prompt", "negative"]) {
      const card = container.querySelector(`[data-testid="param-node-${cardId}"]`)!;
      const handles = [...card.querySelectorAll<HTMLElement>("[data-endpoint-handle]")].map(
        (el) => el.dataset["endpointHandle"],
      );
      /* 一个口一颗点：每张卡一颗，锚点就是它自己的条目 id —— 两卡不再共用候选 id。 */
      expect(handles, `${cardId} 卡应有一颗端点`).toEqual([cardId]);
    }
  });

  it("尺寸只有一张卡，卡内六行形态各一颗端点", () => {
    /* 「尺寸这里不要显示这么多节点，尺寸只显示一个节点」——六行形态挤在一张卡里，
     * 每行一颗圆点：作者拖哪一行，哪一个形态就落到他松手的那一行上。 */
    const { container } = render(
      <WorkflowParamCardColumn
        endpoint={(port, index) => (
          <span data-node-handle={port.handleId} data-node-index={index} />
        )}
        entries={entries}
        io={io}
        resolved={{}}
      />,
    );
    for (const form of SIZE_SUB_IDS) {
      expect(
        container.querySelector(`[data-node-handle="${form}"]`),
        `形态 ${form} 应有自己的端点`,
      ).toBeTruthy();
    }
  });

  it("参考图是数组形态的一张卡：每个槽位一行一颗端点，不再一槽一张卡", () => {
    const refIo: WorkflowIOMap = {
      ...io,
      "7::widget::image_0": {
        direction: "input",
        kind: "widget",
        nodeId: "7",
        nodeTitle: "图像输入",
        name: "image_0",
        label: "image_0",
        type: "IMAGE",
        defaultValue: "",
      },
      "7::widget::image_1": {
        direction: "input",
        kind: "widget",
        nodeId: "7",
        nodeTitle: "图像输入",
        name: "image_1",
        label: "image_1",
        type: "IMAGE",
        defaultValue: "",
      },
    };
    const refEntries = buildParamEntries(refIo, {
      mode: "I2I",
      contractIds: ["prompt", "reference-image", "reference-image-2"],
    });
    const { container } = render(
      <WorkflowParamCardColumn
        endpoint={(port) => <span data-node-handle={port.handleId} />}
        entries={refEntries}
        io={refIo}
        resolved={{}}
      />,
    );
    /* 两个契约槽合成一张「参考图」卡，卡内两行各自的 handle = 槽位 id。 */
    const card = container.querySelector('[data-testid="param-node-reference-image"]');
    expect(card).toBeTruthy();
    expect(container.querySelector('[data-testid="param-node-reference-image-2"]')).toBeNull();
    expect(container.querySelector('[data-node-handle="reference-image"]')).toBeTruthy();
    expect(container.querySelector('[data-node-handle="reference-image-2"]')).toBeTruthy();
    expect(card!.textContent).toContain("参考图");
    expect(card!.textContent).toContain("参考图 2");
    expect(screen.getByTestId("param-node-out-type-reference-image-0").textContent).toBe("IMAGE");
  });

  it("库里没有对外参数时不渲染卡片列", () => {
    const { container } = render(<WorkflowParamCardColumn entries={[]} io={io} resolved={{}} />);
    expect(container.querySelector('[data-testid="workflow-param-card-column"]')).toBeNull();
  });
});

describe("ParamOwnerTag", () => {
  it("有归属时标出对外参数名", () => {
    render(<ParamOwnerTag label="提示词" />);
    expect(screen.getByTestId("wflib-param-owner").textContent).toBe("提示词");
  });

  it("没有归属时不渲染任何东西", () => {
    const { container } = render(<ParamOwnerTag />);
    expect(container.querySelector('[data-testid="wflib-param-owner"]')).toBeNull();
  });
});

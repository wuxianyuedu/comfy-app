import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WidgetInputRow } from "./WidgetInputRow";
import { TooltipProvider } from "~/components/ui/tooltip";
import type { EnrichedWidget } from "../../../workflow/workflow-io";

// vitest globals: false 下 RTL 不会自动 cleanup,需手动注册
afterEach(cleanup);

/** LoadImage 上传位（ComfyUI 自定义 frontend 类型 IMAGEUPLOAD）。 */
function uploadPin(over: Partial<EnrichedWidget> = {}): EnrichedWidget {
  return {
    direction: "input",
    kind: "widget",
    nodeId: "23",
    name: "upload",
    label: "choose 1st frame to upload",
    type: "IMAGEUPLOAD",
    control: "image",
    ioKey: "23::widget::upload",
    ...over,
  };
}

function renderRow(
  entry: EnrichedWidget,
  over: Partial<Parameters<typeof WidgetInputRow>[0]> = {},
) {
  const onPickFile = vi.fn();
  const onValueChange = vi.fn();
  render(
    <WidgetInputRow
      allPins={[entry]}
      compact={false}
      disabled={false}
      entry={entry}
      onPickFile={onPickFile}
      onValueChange={onValueChange}
      uploading={false}
      value={undefined}
      {...over}
    />,
  );
  return { onPickFile, onValueChange };
}

describe("WidgetInputRow — 图片上传位", () => {
  it("标签打印作者 label,而不是 ComfyUI 的通用 localized_name", () => {
    renderRow(uploadPin());
    expect(screen.getByText("choose 1st frame to upload")).toBeInTheDocument();
    expect(screen.queryByText("选择文件上传")).not.toBeInTheDocument();
  });

  it("渲染上传按钮,点击触发选文件", () => {
    const { onPickFile } = renderRow(uploadPin());
    const button = screen.getByRole("button", {
      name: /上传 choose 1st frame to upload/,
    });
    fireEvent.click(button);
    expect(onPickFile).toHaveBeenCalledTimes(1);
  });

  it("已有文件名时展示「已选：<文件名>」", () => {
    renderRow(uploadPin(), { value: "tmp3g2v80p6.png" });
    expect(screen.getByText(/已选：tmp3g2v80p6\.png/)).toBeInTheDocument();
  });

  it("已选时渲染缩略图预览（此前只有一行文件名，选完图看不到图）", () => {
    renderRow(uploadPin(), { value: "tmp3g2v80p6.png" });
    const img = document.querySelector("img");
    expect(img).not.toBeNull();
    expect(img!.getAttribute("src")).toContain("filename=tmp3g2v80p6.png");
  });

  it("未选时不渲染图片（空文件名不拼出一个必然 404 的地址）", () => {
    renderRow(uploadPin());
    expect(document.querySelector("img")).toBeNull();
  });

  it("类型徽章如实打印 IMAGEUPLOAD,不回退成别的类型", () => {
    renderRow(uploadPin());
    expect(screen.getByText("IMAGEUPLOAD")).toBeInTheDocument();
  });

  it("缺类型时徽章回退到控件隐含类型(IMAGE)", () => {
    renderRow(uploadPin({ type: undefined }));
    expect(screen.getByText("IMAGE")).toBeInTheDocument();
  });
});

describe("WidgetInputRow — 类型徽章与 pin 声明一致", () => {
  it("声明 STRING 的普通文本行打印 STRING,不再被改写成 INT", () => {
    renderRow(
      uploadPin({
        name: "text",
        label: "正向提示词",
        type: "STRING",
        control: "text",
        ioKey: "10::widget::text",
      }),
    );
    expect(screen.getByText("STRING")).toBeInTheDocument();
  });

  it("COMBO 行仍打印 COMBO", () => {
    renderRow(
      uploadPin({
        name: "sampler_name",
        label: "采样器",
        type: "COMBO",
        control: "select",
        options: ["euler", "dpmpp_2m"],
        ioKey: "3::widget::sampler_name",
      }),
    );
    expect(screen.getByText("COMBO")).toBeInTheDocument();
  });
});

describe("WidgetInputRow — 同名字段可辨识（#4960）", () => {
  const imagePin = () =>
    uploadPin({
      nodeId: "164",
      nodeTitle: "加载图像",
      name: "image",
      label: "image",
      type: "COMBO",
      control: "select",
      ioKey: "164::widget::image",
    });

  it("字段名 tooltip 带上 #节点ID，多个同名节点可分辨", async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider>
        <WidgetInputRow
          allPins={[imagePin()]}
          compact={false}
          disabled={false}
          entry={imagePin()}
          onPickFile={vi.fn()}
          onRequiredChange={vi.fn()}
          onValueChange={vi.fn()}
          uploading={false}
          value={undefined}
        />
      </TooltipProvider>,
    );
    await user.hover(screen.getByText("image"));
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toContain(
        "#164",
      );
    });
    expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toContain(
      "加载图像",
    );
  });

  it("传入 onFocusNode 时行首圆点可点定位", () => {
    const onFocusNode = vi.fn();
    renderRow(imagePin(), { onRequiredChange: vi.fn(), onFocusNode });
    const dot = screen.getByRole("button", { name: "定位到节点 #164" });
    expect(dot).toHaveAttribute("data-io-focus-node", "164");
    fireEvent.click(dot);
    expect(onFocusNode).toHaveBeenCalledTimes(1);
  });

  it("未传 onFocusNode 时圆点保持纯色标，不变成可点按钮", () => {
    renderRow(imagePin(), { onRequiredChange: vi.fn() });
    expect(screen.queryByRole("button", { name: /定位到节点/ })).not.toBeInTheDocument();
  });
});

describe("WidgetInputRow — 行右侧常驻来源节点名", () => {
  const imagePin = () =>
    uploadPin({
      nodeId: "164",
      nodeTitle: "加载图像",
      name: "image",
      label: "image",
      type: "COMBO",
      control: "select",
      ioKey: "164::widget::image",
    });

  it("缺省不渲染节点名（画布节点 / CreatePanel 观感不变）", () => {
    renderRow(imagePin(), { onRequiredChange: vi.fn() });
    expect(screen.queryByText("加载图像")).not.toBeInTheDocument();
  });

  it("showNodeTitle 时行右侧常驻显示节点名，不靠悬停", () => {
    renderRow(imagePin(), { onRequiredChange: vi.fn(), showNodeTitle: true });
    expect(screen.getByText("加载图像")).toBeInTheDocument();
  });

  it("节点标题为空时不渲染空标签，也不在悬停提示里留孤立的 ·", async () => {
    const user = userEvent.setup();
    renderRow(
      uploadPin({
        nodeId: "5",
        nodeTitle: "  ",
        name: "prompt",
        label: "正向提示词",
        type: "STRING",
        control: "text",
        ioKey: "5::widget::prompt",
      }),
      { onRequiredChange: vi.fn(), showNodeTitle: true },
    );
    expect(document.querySelector("body")?.textContent).not.toContain("· ·");
    await user.hover(screen.getByText("正向提示词"));
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toBe(
        "#5 · prompt",
      );
    });
  });
});

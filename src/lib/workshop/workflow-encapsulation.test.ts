/* ── 工坊封装：落点只认作者连的线 ──
 *
 * 这一层不做任何「按名字 / 节点类名猜槽位」——某个对外口落到工作流的哪一行，
 * 由工作流库里作者拖出来的连线声明（`paramMap.source.mode:<模式>`）。所以每条
 * 「值落到某行」的用例都**先给一条线**；没有线就没有落点（如实上报 unmatched）。
 *
 * 名字启发式的用例（`classifyWorkshopPin` / `classifyVideoPin`）已随实现一起
 * 删除：那套判据本身就是被去掉的东西（猜错时用户无从察觉）。
 */
import { describe, it, expect } from "vitest";
import {
  buildEncapsulatedInputs,
  describeBlockedComboInputs,
  describeUnmatchedInputs,
  exposedValueOf,
  negativeAsPositiveText,
  pruneEmptyExposedValues,
  withExposedValue,
} from "./workflow-encapsulation";
import {
  isVideoMode,
  modeUsesFirstFrame,
  modeUsesLastFrame,
} from "~/lib/workflow/workflow-exposed-params";
import type { WorkflowIOEntry, WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import type { SizePresetTable, SizeSpec } from "~/lib/media/size-presets";
import { DEFAULT_SIZE_PRESET_TABLE } from "~/lib/media/size-presets";

/** 尺寸表达（比例 + 分辨率 / 比例 + 百万像素 + 倍数）—— 工坊下发的唯一尺寸口径。 */
const sizeSpec = (over: Partial<SizeSpec> = {}): SizeSpec => ({
  ratio: "3:4",
  clarity: "1k",
  multiple: 64,
  ...over,
});

/** 作者在某个模式下连的线（落库形状 `paramMap.source.mode:<模式>`）。 */
function wire(mode: string, lines: Record<string, string | null>): Record<string, unknown> {
  return { source: { [`mode:${mode}`]: lines } };
}

/** 取 workflowInputs 里的某个 name 的值。 */
function valueOf(inputs: Array<{ name: string; value: unknown }>, name: string): unknown {
  return inputs.find((i) => i.name === name)?.value;
}

/* ── 测试夹具 ─────────────────────────────────────────────── */

/** 一个典型的自定义工作流 IO：提示词 + 负向 + 尺寸对 + 若干内部参数 + 图片口。 */
const IO: WorkflowIOMap = {
  text: {
    direction: "input",
    kind: "widget",
    nodeId: "6",
    name: "text",
    label: "positive_prompt",
    type: "STRING",
    multiline: true,
    defaultValue: "a cat",
  },
  negative: {
    direction: "input",
    kind: "widget",
    nodeId: "7",
    name: "text",
    label: "negative_prompt",
    type: "STRING",
    multiline: true,
    defaultValue: "blurry",
  },
  width: {
    direction: "input",
    kind: "widget",
    nodeId: "5",
    name: "width",
    type: "INT",
    defaultValue: 512,
  },
  height: {
    direction: "input",
    kind: "widget",
    nodeId: "5",
    name: "height",
    type: "INT",
    defaultValue: 768,
  },
  steps: {
    direction: "input",
    kind: "widget",
    nodeId: "3",
    name: "steps",
    type: "INT",
    defaultValue: 28,
  },
  seed: {
    direction: "input",
    kind: "widget",
    nodeId: "3",
    name: "seed",
    type: "INT",
    defaultValue: 42,
  },
  initImage: {
    direction: "input",
    kind: "widget",
    nodeId: "9",
    name: "image",
    type: "IMAGEUPLOAD",
    defaultValue: "",
  },
  model: {
    direction: "input",
    kind: "param",
    nodeId: "4",
    name: "model",
    type: "MODEL",
  },
  out: {
    direction: "output",
    kind: "output",
    nodeId: "10",
    name: "IMAGE",
  },
};

/* ── 落点只认作者连的线 ───────────────────────────────────── */

describe("落点只认作者连的线", () => {
  it("提示词 / 负向各自连线：值落到各自那一行", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("T2I", { prompt: "text", negative: "negative" }),
      mode: "T2I",
      values: { prompt: "a dog", negativePrompt: "lowres" },
    });
    expect(res.workflowInputs).toContainEqual({
      nodeId: "6",
      name: "text",
      value: "a dog",
    });
    expect(res.workflowInputs).toContainEqual({
      nodeId: "7",
      name: "text",
      value: "lowres",
    });
    expect(res.unmatched).toEqual([]);
  });

  it("两行同名 `text` 也能分清：谁是谁由线说，不由名字说", () => {
    /* 真实文生图里两个 CLIPTextEncode 的 pin 名与显示名完全一样。旧实现只能靠
     * 「名字里有没有 negative」猜，猜不出就把口子丢了；现在作者把两个口各连到
     * 自己那一行，两条线指向不同节点 —— 名字一样也不影响。 */
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("T2I", { prompt: "negative", negative: "text" }),
      mode: "T2I",
      values: { prompt: "正向", negativePrompt: "负向" },
    });
    /* 线说了算：正向口这次落到 nodeId 7，负向口落到 nodeId 6。 */
    expect(res.workflowInputs).toContainEqual({
      nodeId: "7",
      name: "text",
      value: "正向",
    });
    expect(res.workflowInputs).toContainEqual({
      nodeId: "6",
      name: "text",
      value: "负向",
    });
  });

  it("没连线的口给了值 → 如实进 unmatched，不替作者挑端口", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: null,
      mode: "T2I",
      values: { prompt: "x" },
    });
    expect(res.unmatched).toContain("prompt");
    /* 不下发任何东西：工作流图内自带的值照旧生效（工坊不塞默认值）。 */
    expect(res.workflowInputs).toEqual([]);
  });

  it("未连线的内部参数不下发（不再是「把每个 pin 的默认值都塞进载荷」）", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("T2I", { prompt: "text" }),
      mode: "T2I",
      values: { prompt: "x" },
    });
    expect(res.workflowInputs).toEqual([{ nodeId: "6", name: "text", value: "x" }]);
  });

  it("作者显式断开（null）的口：值落不下去，如实上报", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("T2I", { prompt: null }),
      mode: "T2I",
      values: { prompt: "x" },
    });
    expect(res.unmatched).toContain("prompt");
    expect(res.workflowInputs).toEqual([]);
  });

  it("落点端口已被改版移除 → 按未配置处理，不静默落空", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("T2I", { prompt: "9::widget::gone" }),
      mode: "T2I",
      values: { prompt: "x" },
    });
    expect(res.unmatched).toContain("prompt");
    expect(res.workflowInputs).toEqual([]);
  });

  it("模式为空：不存在脱离模式的手工线 → 一律未配置", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("T2I", { prompt: "text" }),
      mode: null,
      values: { prompt: "x" },
    });
    expect(res.unmatched).toContain("prompt");
    expect(res.workflowInputs).toEqual([]);
  });

  it("另一模式的线不在本模式生效", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("I2I", { prompt: "text" }),
      mode: "T2I",
      values: { prompt: "x" },
    });
    expect(res.unmatched).toContain("prompt");
  });
});

/* ── 尺寸：形态由作者连的子口声明 ─────────────────────────── */

describe("尺寸：形态由作者连的子口声明，值按形态派", () => {
  it("宽 + 高两条线：宽高按场景尺寸表算出", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("T2I", {
        "size-width": "width",
        "size-height": "height",
      }),
      mode: "T2I",
      values: { size: sizeSpec() },
    });
    expect(valueOf(res.workflowInputs, "width")).toBe(768);
    expect(valueOf(res.workflowInputs, "height")).toBe(1024);
    expect(res.unmatched).toEqual([]);
  });

  it("声明「尺寸取自首张参考图」后，外部尺寸值不下发也不报 unmatched", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: {
        ...wire("I2I", { "size-width": "width", "size-height": "height" }),
        sizeSource: { "mode:I2I": { from: "reference-image" } },
      },
      mode: "I2I",
      values: { size: sizeSpec() },
    });
    expect(valueOf(res.workflowInputs, "width")).toBeUndefined();
    expect(valueOf(res.workflowInputs, "height")).toBeUndefined();
    expect(res.unmatched).toEqual([]);
  });

  it("比例 + 像素量 + 倍数三条线：各自按形态取值（比例写端口自己的候选）", () => {
    const io: WorkflowIOMap = {
      ar: {
        direction: "input",
        kind: "widget",
        nodeId: "1",
        name: "aspect_ratio",
        type: "COMBO",
        defaultValue: "16:9 (Widescreen)",
        options: ["1:1 (Square)", "16:9 (Widescreen)", "9:16 (Portrait)"],
      },
      mp: {
        direction: "input",
        kind: "widget",
        nodeId: "1",
        name: "megapixels",
        type: "FLOAT",
        defaultValue: 1,
      },
      mul: {
        direction: "input",
        kind: "widget",
        nodeId: "1",
        name: "multiple",
        type: "INT",
        defaultValue: 8,
      },
    };
    const res = buildEncapsulatedInputs({
      io,
      paramMap: wire("T2I", {
        "size-aspect": "ar",
        "size-megapixels": "mp",
        "size-multiple": "mul",
      }),
      mode: "T2I",
      values: {
        size: sizeSpec({ ratio: "9:16 竖屏", clarity: "2M", multiple: 32 }),
      },
    });
    /* 比例必须写端口自己声明的候选值（逐字命中），不是工坊的短标签。 */
    expect(valueOf(res.workflowInputs, "aspect_ratio")).toBe("9:16 (Portrait)");
    expect(valueOf(res.workflowInputs, "megapixels")).toBe(2);
    expect(valueOf(res.workflowInputs, "multiple")).toBe(32);
    expect(res.unmatched).toEqual([]);
  });

  it("同一档位在视频场景是另一组值（场景由模式码推）", () => {
    const io: WorkflowIOMap = {
      w: {
        direction: "input",
        kind: "widget",
        nodeId: "1",
        name: "width",
        type: "INT",
      },
      h: {
        direction: "input",
        kind: "widget",
        nodeId: "1",
        name: "height",
        type: "INT",
      },
    };
    const res = buildEncapsulatedInputs({
      io,
      paramMap: wire("I2V", {
        "size-width": "w",
        "size-height": "h",
      }),
      mode: "I2V",
      values: { size: sizeSpec({ ratio: "16:9 横屏" }) },
    });
    expect(valueOf(res.workflowInputs, "width")).toBe(1280);
    expect(valueOf(res.workflowInputs, "height")).toBe(720);
  });

  it("只连了一个子口：算接住了（另一维由图内默认值补）", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("T2I", { "size-width": "width" }),
      mode: "T2I",
      values: { size: sizeSpec() },
    });
    expect(res.workflowInputs).toEqual([{ nodeId: "5", name: "width", value: 768 }]);
    /* 工坊只送一个尺寸表达，工作流接住其中一路即算接住 —— 不报子口级噪音。 */
    expect(res.unmatched).toEqual([]);
  });

  it("一个尺寸子口都没连：值落不下去，如实上报一次 size", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("T2I", { prompt: "text" }),
      mode: "T2I",
      values: { size: sizeSpec() },
    });
    expect(res.workflowInputs).toEqual([]);
    expect(res.unmatched).toEqual(["size"]);
  });

  it("比例候选里认不出 → 不写非法值（该子口不上报，图内默认值生效）", () => {
    const io: WorkflowIOMap = {
      ar: {
        direction: "input",
        kind: "widget",
        nodeId: "1",
        name: "aspect_ratio",
        type: "COMBO",
        defaultValue: "Widescreen",
        options: ["Widescreen", "Portrait"],
      },
    };
    const res = buildEncapsulatedInputs({
      io,
      paramMap: wire("T2I", { "size-aspect": "ar" }),
      mode: "T2I",
      values: { size: sizeSpec({ ratio: "16:9 横屏" }) },
    });
    /* 写一个解不出比例的候选只会让 ComfyUI 静默回落到第一个选项（看起来像
     *  「改了没生效」），所以不写 —— 端口图内的默认值照旧生效。 */
    expect(res.workflowInputs).toEqual([]);
  });
});

/* ── 图片槽位：同名 pin 由线区分 ─────────────────────────── */

/** 一个典型的图生视频工作流：两个上传口**同名同类型**（只有节点不同）。 */
const VIDEO_IO: WorkflowIOMap = {
  prompt: {
    direction: "input",
    kind: "widget",
    nodeId: "1",
    name: "text",
    label: "positive_prompt",
    type: "STRING",
    multiline: true,
    defaultValue: "a running cat",
  },
  firstFrame: {
    direction: "input",
    kind: "widget",
    nodeId: "20",
    name: "image",
    type: "IMAGEUPLOAD",
    defaultValue: "",
  },
  lastFrame: {
    direction: "input",
    kind: "widget",
    nodeId: "21",
    name: "image",
    type: "IMAGEUPLOAD",
    defaultValue: "",
  },
  frames: {
    direction: "input",
    kind: "widget",
    nodeId: "30",
    name: "length",
    type: "INT",
    defaultValue: 81,
  },
};

describe("图片槽位：同名 pin 由线区分，不看名字 / 节点类名", () => {
  it("首尾帧：两个都叫 image 的上传口，作者连给谁就是谁", () => {
    /* 旧实现按节点类名（LoadImageFirstFrame / LoadImageLastFrame）或 pin 名里的
     *  「首帧 / 尾帧」猜；两个口名字一样、类名又认不出时只能猜错。现在两条线
     *  各自指向一个节点，首帧不会串到尾帧。 */
    const res = buildEncapsulatedInputs({
      io: VIDEO_IO,
      paramMap: wire("FLF2V", {
        "first-frame": "firstFrame",
        "last-frame": "lastFrame",
      }),
      mode: "FLF2V",
      values: { firstFrame: "a.png", lastFrame: "b.png" },
    });
    expect(res.workflowInputs).toContainEqual({
      nodeId: "20",
      name: "image",
      value: "a.png",
    });
    expect(res.workflowInputs).toContainEqual({
      nodeId: "21",
      name: "image",
      value: "b.png",
    });
    expect(res.unmatched).toEqual([]);
  });

  it("作者把首帧连到第二个上传口 → 就落那一行（名字里的 first 不算数）", () => {
    const res = buildEncapsulatedInputs({
      io: VIDEO_IO,
      paramMap: wire("I2V", { "first-frame": "lastFrame" }),
      mode: "I2V",
      values: { firstFrame: "a.png" },
    });
    expect(res.workflowInputs).toEqual([{ nodeId: "21", name: "image", value: "a.png" }]);
  });

  it("镜头图（referenceImages 第一张）落到作者连的首帧口", () => {
    const res = buildEncapsulatedInputs({
      io: VIDEO_IO,
      paramMap: wire("I2V", { "first-frame": "firstFrame" }),
      mode: "I2V",
      values: { referenceImages: ["shot.png"] },
    });
    expect(res.workflowInputs).toContainEqual({
      nodeId: "20",
      name: "image",
      value: "shot.png",
    });
    expect(res.unmatched).toEqual([]);
  });

  it("尾帧口没连线（工作流没有尾帧槽）→ 如实上报，不塞给别的上传口", () => {
    const io: WorkflowIOMap = {
      prompt: VIDEO_IO.prompt!,
      firstFrame: VIDEO_IO.firstFrame!,
    };
    const res = buildEncapsulatedInputs({
      io,
      paramMap: wire("I2V", { "first-frame": "firstFrame" }),
      mode: "I2V",
      values: { firstFrame: "a.png", lastFrame: "b.png" },
    });
    expect(res.unmatched).toContain("last-frame");
    expect(res.workflowInputs).toContainEqual({
      nodeId: "20",
      name: "image",
      value: "a.png",
    });
  });

  it("工坊给了图、但这个模式不暴露图片口 → 阻断并点名（不静默回退文生图）", () => {
    expect(() =>
      buildEncapsulatedInputs({
        io: IO,
        paramMap: wire("T2I", { prompt: "text" }),
        mode: "T2I",
        values: { prompt: "x", referenceImages: ["r.png"] },
      }),
    ).toThrow(/没有参考图输入口/);
  });

  it("图像模式：参考图全部经 reference-image 口落下，不报「首帧未生效」(#4856)", () => {
    const res = buildEncapsulatedInputs({
      io: { ...IO, ref2: { ...IO.initImage!, nodeId: "11" } },
      paramMap: wire("I2I", {
        "reference-image": "initImage",
        "reference-image-2": "ref2",
      }),
      mode: "I2I",
      /* 默认契约只给 1 个参考图槽；两槽是作者在契约编辑器里追加的形态。 */
      contractIds: ["prompt", "negative", "reference-image", "reference-image-2", "size", "seed"],
      values: {
        referenceImages: ["r1.png", "r2.png"],
      },
    });
    expect(valueOf(res.workflowInputs, "image")).toBe("r1.png");
    expect(res.unmatched).toEqual([]);
  });

  it("参考图超出契约口数但仍在挂载容量内 → 不误报（#4856：超出部分由挂载补位接住）", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("I2I", { "reference-image": "initImage" }),
      mode: "I2I",
      /* 契约只登记一个参考图口（与 MiniMax 这类「1 契约口 + 挂载补位」同形）：
       * 第 2 张参考图由挂载补位接住，不算丢图。 */
      contractIds: ["prompt", "negative", "reference-image", "size", "seed"],
      values: { referenceImages: ["r1.png", "r2.png"] },
      mountReferenceCapacity: 2,
    });
    expect(res.unmatched).toEqual([]);
  });

  it("参考图超出（契约口 + 挂载容量）→ 如实报「参考图」（#4856：不静默丢图）", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("I2I", { "reference-image": "initImage" }),
      mode: "I2I",
      contractIds: ["prompt", "negative", "reference-image", "size", "seed"],
      values: { referenceImages: ["r1.png", "r2.png", "r3.png"] },
      mountReferenceCapacity: 2,
    });
    expect(res.unmatched).toContain("reference-image");
    expect(res.unmatched).not.toContain("first-frame");
  });

  it("图像模式：显式给首帧 / 尾帧 / 时长也不派生、不补报（视频专用）", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("I2I", { "reference-image": "initImage" }),
      mode: "I2I",
      values: {
        referenceImages: ["r1.png"],
        firstFrame: "head.png",
        lastFrame: "tail.png",
        duration: 5,
        frames: 81,
      },
    });
    expect(valueOf(res.workflowInputs, "image")).toBe("r1.png");
    expect(res.unmatched).toEqual([]);
  });

  it("视频模式：参考图在场而首帧口没连，仍如实补报（保护不丢）", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("I2V", { prompt: "text" }),
      mode: "I2V",
      values: { referenceImages: ["r1.png"] },
    });
    expect(res.unmatched).toContain("first-frame");
  });

  it("图生图：两张参考图各落到作者连的那一行（同名 pin 也分得清）", () => {
    const io: WorkflowIOMap = {
      ...IO,
      ref2: { ...IO.initImage!, nodeId: "11" },
    };
    const res = buildEncapsulatedInputs({
      io,
      paramMap: wire("I2I", {
        "reference-image": "initImage",
        "reference-image-2": "ref2",
      }),
      mode: "I2I",
      /* 默认契约只给 1 个参考图槽；两槽是作者在契约编辑器里追加的形态。 */
      contractIds: ["prompt", "negative", "reference-image", "reference-image-2", "size", "seed"],
      values: { referenceImages: ["a.png", "b.png"] },
    });
    expect(res.workflowInputs).toContainEqual({
      nodeId: "9",
      name: "image",
      value: "a.png",
    });
    expect(res.workflowInputs).toContainEqual({
      nodeId: "11",
      name: "image",
      value: "b.png",
    });
  });

  it("参考图上限（#4537）：配置 maxReferences 后，超出上限的参考图不参与装载", () => {
    const io: WorkflowIOMap = {
      ...IO,
      ref2: { ...IO.initImage!, nodeId: "11" },
    };
    const paramMap = {
      ...wire("I2I", {
        "reference-image": "initImage",
        "reference-image-2": "ref2",
      }),
      /* 工作流级上限：只吃 1 张参考图。 */
      referenceLoaders: { maxReferences: 1 },
    };
    const res = buildEncapsulatedInputs({
      io,
      paramMap,
      mode: "I2I",
      values: { referenceImages: ["a.png", "b.png"] },
    });
    expect(res.workflowInputs).toContainEqual({
      nodeId: "9",
      name: "image",
      value: "a.png",
    });
    expect(res.workflowInputs).not.toContainEqual({
      nodeId: "11",
      name: "image",
      value: "b.png",
    });
  });

  it("参考图上限未配置时行为不变（两张都落）", () => {
    const io: WorkflowIOMap = {
      ...IO,
      ref2: { ...IO.initImage!, nodeId: "11" },
    };
    const res = buildEncapsulatedInputs({
      io,
      paramMap: {
        ...wire("I2I", {
          "reference-image": "initImage",
          "reference-image-2": "ref2",
        }),
        referenceLoaders: {},
      },
      mode: "I2I",
      /* 默认契约只给 1 个参考图槽；两槽是作者在契约编辑器里追加的形态。 */
      contractIds: ["prompt", "negative", "reference-image", "reference-image-2", "size", "seed"],
      values: { referenceImages: ["a.png", "b.png"] },
    });
    expect(res.workflowInputs).toContainEqual({
      nodeId: "11",
      name: "image",
      value: "b.png",
    });
  });
});

/* ── 自定义口：作者自己声明的口 ───────────────────────────── */

describe("自定义口：作者声明什么口，工坊就能给它落什么值", () => {
  /** 该模式生效的契约口清单（含一个文本口与一个数字口）。 */
  const contractIds = ["prompt", "custom-text-1", "custom-number-2"];

  it("文本自定义口：按 id 给值 → 落到作者连的那一行", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("T2I", { "custom-text-1": "text" }),
      mode: "T2I",
      values: { custom: { "custom-text-1": "水彩风格" } },
      contractIds,
    });
    expect(res.workflowInputs).toContainEqual({
      nodeId: "6",
      name: "text",
      value: "水彩风格",
    });
    expect(res.unmatched).toEqual([]);
  });

  it("数字自定义口下发的是数字（写成字符串会被数值端口判成非法值）", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("T2I", { "custom-number-2": "negative" }),
      mode: "T2I",
      values: { custom: { "custom-number-2": 7 } },
      contractIds,
    });
    /* 值原样下发（不经过任何字符串化）：数值端口收到 `"7"` 时会被判成非法值，
     *  静默回落到工作流图内的默认值（用户看到的就是「填了没生效」）。 */
    expect(res.workflowInputs).toHaveLength(1);
    expect(res.workflowInputs[0]?.value).toBe(7);
    expect(typeof res.workflowInputs[0]?.value).toBe("number");
  });

  it("没给契约清单（只认内置契约）→ 值落不下去，如实进 unmatched", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("T2I", { "custom-text-1": "text" }),
      mode: "T2I",
      values: { custom: { "custom-text-1": "水彩风格" } },
    });
    expect(res.workflowInputs).toEqual([]);
    expect(res.unmatched).toContain("custom-text-1");
  });

  it("读写自定义口的值走同一份映射（表单与下发的口径一致）", () => {
    const written = withExposedValue({}, "custom-text-1", "水彩风格");
    expect(written.custom?.["custom-text-1"]).toBe("水彩风格");
    expect(exposedValueOf(written, "custom-text-1")).toBe("水彩风格");
  });

  it("空串当「没给」；数字口不按假值剪（0 是有效值）", () => {
    expect(pruneEmptyExposedValues({ custom: { "custom-text-1": "  " } }).custom).toBeUndefined();
    expect(pruneEmptyExposedValues({ custom: { "custom-number-2": 0 } }).custom).toEqual({
      "custom-number-2": 0,
    });
    expect(pruneEmptyExposedValues({ custom: { "custom-text-1": " ok " } }).custom).toEqual({
      "custom-text-1": "ok",
    });
  });
});

/* ── 时长：单位与候选由落点端口声明 ───────────────────────── */

describe("时长：单位与候选由落点端口声明", () => {
  const pinOf = (over: Partial<WorkflowIOEntry>): WorkflowIOEntry => ({
    direction: "input",
    kind: "widget",
    nodeId: "12",
    name: "length",
    type: "INT",
    defaultValue: 81,
    ...over,
  });

  it("按帧表达的端口吃 frames，按秒表达的端口吃 duration", () => {
    const byFrames = buildEncapsulatedInputs({
      io: { length: pinOf({}) },
      paramMap: wire("I2V", { duration: "length" }),
      mode: "I2V",
      values: { frames: 49 },
    });
    expect(valueOf(byFrames.workflowInputs, "length")).toBe(49);

    const bySeconds = buildEncapsulatedInputs({
      io: {
        secs: pinOf({
          nodeId: "13",
          name: "duration",
          type: "FLOAT",
          defaultValue: 5,
        }),
      },
      paramMap: wire("I2V", { duration: "secs" }),
      mode: "I2V",
      values: { duration: 8 },
    });
    expect(valueOf(bySeconds.workflowInputs, "duration")).toBe(8);
  });

  it("端口声明了候选（COMBO）时按候选收敛：命不中就取最近档", () => {
    const io = {
      length: pinOf({ defaultValue: 16, options: ["16", "24", "32"] }),
    };
    const exact = buildEncapsulatedInputs({
      io,
      paramMap: wire("I2V", { duration: "length" }),
      mode: "I2V",
      values: { frames: 24 },
    });
    expect(valueOf(exact.workflowInputs, "length")).toBe(24);

    /* 81 不在候选里 → 取最近档 32，而不是写 81 让 ComfyUI 静默回落。 */
    const near = buildEncapsulatedInputs({
      io,
      paramMap: wire("I2V", { duration: "length" }),
      mode: "I2V",
      values: { frames: 81 },
    });
    expect(valueOf(near.workflowInputs, "length")).toBe(32);
  });

  it("候选不是数字 → 不写非法值（值不落，图内默认值生效）", () => {
    const res = buildEncapsulatedInputs({
      io: { length: pinOf({ defaultValue: 16, options: ["auto", "long"] }) },
      paramMap: wire("I2V", { duration: "length" }),
      mode: "I2V",
      values: { frames: 81 },
    });
    expect(res.workflowInputs).toEqual([]);
  });

  it("时长口没连线 → 不落值", () => {
    const res = buildEncapsulatedInputs({
      io: { length: pinOf({}) },
      paramMap: wire("I2V", { prompt: "length" }),
      mode: "I2V",
      values: { frames: 49 },
    });
    expect(res.workflowInputs).toEqual([]);
    expect(res.unmatched).toContain("duration");
  });
});

/* ── 边界 ────────────────────────────────────────────────── */

describe("边界", () => {
  it("空 IO 表安全返回空结果", () => {
    const res = buildEncapsulatedInputs({
      io: null,
      paramMap: wire("T2I", { prompt: "text" }),
      mode: "T2I",
      values: { prompt: "x" },
    });
    expect(res.workflowInputs).toEqual([]);
    expect(res.unmatched).toEqual([]);
  });

  it("什么都没给 → 什么都不下发，也不报未配置", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("T2I", { prompt: "text" }),
      mode: "T2I",
      values: {},
    });
    expect(res.workflowInputs).toEqual([]);
    expect(res.unmatched).toEqual([]);
  });

  it("畸形 paramMap 不抛（按「没有线」处理）", () => {
    for (const bad of [42, "x", [], { source: [] }, { source: { nope: {} } }]) {
      const res = buildEncapsulatedInputs({
        io: IO,
        paramMap: bad,
        mode: "T2I",
        values: { prompt: "x" },
      });
      expect(res.unmatched).toContain("prompt");
    }
  });
});

/* ── 契约口 ↔ 对外值字段的单一映射 ─────────────────────────── */

describe("契约口 ↔ 对外值字段：读写共用一份映射", () => {
  it("口名与字段名不同名也能对上（negative → negativePrompt）", () => {
    const values = { negativePrompt: "lowres" };
    expect(exposedValueOf(values, "negative")).toBe("lowres");
    expect(withExposedValue(values, "negative", "blurry").negativePrompt).toBe("blurry");
  });

  it("参考图口按序号落槽位（第一张不带序号）", () => {
    const values = { referenceImages: ["a.png", "b.png"] };
    expect(exposedValueOf(values, "reference-image")).toBe("a.png");
    expect(exposedValueOf(values, "reference-image-2")).toBe("b.png");
    expect(withExposedValue(values, "reference-image-2", "c.png")).toMatchObject({
      referenceImages: ["a.png", "c.png"],
    });
  });

  it("首帧 / 尾帧各写自己的字段，不互相串", () => {
    const values = withExposedValue(
      withExposedValue({}, "first-frame", "head.png"),
      "last-frame",
      "tail.png",
    );
    expect(values.firstFrame).toBe("head.png");
    expect(values.lastFrame).toBe("tail.png");
    expect(exposedValueOf(values, "first-frame")).toBe("head.png");
  });

  it("认不出的口：读回空串、写回原值（不凭空造字段）", () => {
    const values = { prompt: "x" };
    expect(exposedValueOf(values, "steps")).toBe("");
    expect(withExposedValue(values, "steps", "28")).toBe(values);
  });

  it("缺值口读回空串（表单初值不出现 undefined）", () => {
    expect(exposedValueOf({}, "prompt")).toBe("");
    expect(exposedValueOf({}, "reference-image-3")).toBe("");
  });
});

describe("提交前清洗：空串一律当「没给」", () => {
  it("清空的口被剪掉（不把图内作者的负向提示词抹成空）", () => {
    const out = pruneEmptyExposedValues({
      prompt: "一只猫",
      negativePrompt: "",
      firstFrame: "   ",
    });
    expect(out).toEqual({ prompt: "一只猫" });
  });

  it("参考图里的空槽位被剔除（不留空洞）", () => {
    const out = pruneEmptyExposedValues({
      referenceImages: ["a.png", "", "  "],
    });
    expect(out.referenceImages).toEqual(["a.png"]);
  });

  it("尺寸 / 时长 / 帧数是结构值，原样保留", () => {
    const size = sizeSpec();
    const out = pruneEmptyExposedValues({ size, duration: 5, frames: 81 });
    expect(out).toEqual({ size, duration: 5, frames: 81 });
  });
});

/* ── 视频模式判定（契约表导出） ───────────────────────────── */

describe("视频模式判定", () => {
  it("视频模式码命中，图类模式码不命中", () => {
    for (const code of ["T2V", "I2V", "TI2V", "FLF2V", "S2V", "V2V"]) {
      expect(isVideoMode(code)).toBe(true);
    }
    for (const code of ["T2I", "I2I", "Inpaint", "Upscale", "", null, undefined]) {
      expect(isVideoMode(code)).toBe(false);
    }
  });

  it("自带首帧的模式只有 I2V 家族", () => {
    for (const code of ["I2V", "ti2v", "FLF2V", "S2V"]) {
      expect(modeUsesFirstFrame(code)).toBe(true);
    }
    expect(modeUsesFirstFrame("T2V")).toBe(false);
    expect(modeUsesFirstFrame(null)).toBe(false);
  });

  it("需要尾帧的是首尾帧家族与单图生视频（基线 JSON 的口径）", () => {
    expect(modeUsesLastFrame("FLF2V")).toBe(true);
    expect(modeUsesLastFrame("FMF2V")).toBe(true);
    expect(modeUsesLastFrame("I2V")).toBe(true);
  });
});

describe("种子口：连了才落，没连落不下去（实际是否可换由工作流决定）", () => {
  it("作者把「种子」口连到 seed 行 → values.seed 落到那一行", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("T2I", { prompt: "text", seed: "seed" }),
      mode: "T2I",
      values: { prompt: "a dog", seed: 999 },
    });
    expect(res.workflowInputs).toContainEqual({
      nodeId: "3",
      name: "seed",
      value: 999,
    });
    expect(res.unmatched).toEqual([]);
  });

  it("作者没连「种子」口 → values.seed 落不下去，进 unmatched（用工作流图内 seed）", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("T2I", { prompt: "text" }),
      mode: "T2I",
      values: { prompt: "a dog", seed: 999 },
    });
    expect(res.workflowInputs.some((i) => i.name === "seed")).toBe(false);
    expect(res.unmatched).toContain("seed");
  });

  it("exposedValueOf / withExposedValue 对种子口按数字读写；空值清掉", () => {
    const next = withExposedValue({}, "seed", 123);
    expect(next.seed).toBe(123);
    expect(exposedValueOf(next, "seed")).toBe("123");
    // 字符串数字写回也归一成数字
    expect(withExposedValue({}, "seed", "456").seed).toBe(456);
    // 空串 → 清掉该值（回落工作流图内 seed）
    expect(withExposedValue({ seed: 1 }, "seed", "").seed).toBeUndefined();
  });

  it("pruneEmpty 保留 seed（含 0 这个有效值），没给则不写", () => {
    expect(pruneEmptyExposedValues({ seed: 0 }).seed).toBe(0);
    expect(pruneEmptyExposedValues({}).seed).toBeUndefined();
  });
});

describe("unmatched 的用户口径：describeUnmatchedInputs", () => {
  it("全部落了端口（空数组）→ null，调用方不必提示", () => {
    expect(describeUnmatchedInputs([])).toBeNull();
  });

  it("预制口翻译成用户口径名，不用契约口 id 直接糊脸", () => {
    expect(describeUnmatchedInputs(["seed"])).toContain("种子");
    expect(describeUnmatchedInputs(["prompt"])).toContain("正向提示词");
    expect(describeUnmatchedInputs(["negative"])).toContain("负向提示词");
    expect(describeUnmatchedInputs(["size"])).toContain("尺寸");
    expect(describeUnmatchedInputs(["duration"])).toContain("时长");
  });

  it("参考图各序号统一叫「参考图」，多条只报一次", () => {
    const text = describeUnmatchedInputs(["reference-image", "reference-image-2"]);
    expect(text).toContain("参考图");
    expect((text ?? "").match(/参考图/g)).toHaveLength(1);
  });

  it("同一个标签去重；提示里给出可行动的下一步（去工作流库连线）", () => {
    const text = describeUnmatchedInputs(["seed", "seed"]);
    expect(text).toContain("种子");
    expect(text).not.toContain("种子、种子");
    expect(text).toContain("工作流库");
  });

  it("自定义口没有内置名：原样展示 id，不冒充预制口", () => {
    expect(describeUnmatchedInputs(["custom-text-1"])).toContain("自定义口 custom-text-1");
  });
});

/* ── 尺寸换算按生效表（ISSUE #3972）────────────────────────── */

describe("尺寸换算按生效表：设置里改过的表在封装层真的生效", () => {
  /** 把 image 场景 16:9 / 1k 改成 1280×720 的生效表（项目默认是 1024×576）。 */
  const effectiveTable = (): SizePresetTable => {
    const table = structuredClone(DEFAULT_SIZE_PRESET_TABLE);
    const row = table.image["16:9 横屏"]!;
    row["1k"] = { width: 1280, height: 720 };
    return table;
  };
  const size16x9 = sizeSpec({ ratio: "16:9 横屏", clarity: "1k" });
  const wireWidthHeight = wire("T2I", { "size-width": "width", "size-height": "height" });

  it("传入生效表：宽高按表算（1280×720）——服务端 / 客户端都喂同一份生效表", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wireWidthHeight,
      mode: "T2I",
      values: { size: size16x9 },
      table: effectiveTable(),
    });
    expect(valueOf(res.workflowInputs, "width")).toBe(1280);
    expect(valueOf(res.workflowInputs, "height")).toBe(720);
    expect(res.unmatched).toEqual([]);
  });

  it("不传表：回落编译进包的项目默认（1024×576）——参数缺失不劣化", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wireWidthHeight,
      mode: "T2I",
      values: { size: size16x9 },
    });
    expect(valueOf(res.workflowInputs, "width")).toBe(1024);
    expect(valueOf(res.workflowInputs, "height")).toBe(576);
  });

  it("分辨率档端口：档位按生效表反解，不传表会偏档（ISSUE #4099）", () => {
    const io: WorkflowIOMap = {
      res: {
        direction: "input",
        kind: "widget",
        nodeId: "12",
        name: "resolution",
        type: "COMBO",
        defaultValue: "1k",
        options: ["1k", "2k", "4k"],
      },
    };
    const args = {
      io,
      paramMap: wire("T2I", { "size-resolution": "res" }),
      mode: "T2I",
      values: { size: size16x9 },
    };
    /* 生效表把 16:9 / 1k 改成 1920×1080：正向算出 "1920x1080"，按**同一份表**
     * 反解仍是 1k。修复前（#4099）反解固定用默认表，这里会拿到 "2k"（1920×1080
     * 离默认 2k = 2048×1152 更近）—— 正是偏档形。 */
    const withTable = buildEncapsulatedInputs({ ...args, table: effectiveTable() });
    expect(valueOf(withTable.workflowInputs, "resolution")).toBe("1k");
    /* 不传表：正向与反解都回落默认表，自洽地得 1k（参数缺失不劣化）。 */
    const withDefault = buildEncapsulatedInputs(args);
    expect(valueOf(withDefault.workflowInputs, "resolution")).toBe("1k");
  });
});

describe("LoRA 契约口的控件值读写（#4494）", () => {
  it("exposedValueOf / withExposedValue 对 lora-name 按文本读写；空串清掉", () => {
    const next = withExposedValue({}, "lora-name", "某角色v2");
    expect(next.loraName).toBe("某角色v2");
    expect(exposedValueOf(next, "lora-name")).toBe("某角色v2");
    expect(exposedValueOf({}, "lora-name")).toBe("");
    expect(withExposedValue({ loraName: "某角色v2" }, "lora-name", "").loraName).toBeUndefined();
  });

  it("lora-strength 按数字读写（浮点不取整）；空串 / 非数字清掉", () => {
    const next = withExposedValue({}, "lora-strength", 0.8);
    expect(next.loraStrength).toBe(0.8);
    expect(exposedValueOf(next, "lora-strength")).toBe("0.8");
    expect(withExposedValue({}, "lora-strength", "0.65").loraStrength).toBe(0.65);
    expect(
      withExposedValue({ loraStrength: 0.8 }, "lora-strength", "").loraStrength,
    ).toBeUndefined();
    expect(withExposedValue({}, "lora-strength", "abc").loraStrength).toBeUndefined();
    expect(exposedValueOf({}, "lora-strength")).toBe("");
  });

  it("pruneEmpty 保留 loraName / loraStrength（含 0 这个有效值），空串剪掉", () => {
    const pruned = pruneEmptyExposedValues({ loraName: "某角色", loraStrength: 0 });
    expect(pruned.loraName).toBe("某角色");
    expect(pruned.loraStrength).toBe(0);
    expect(pruneEmptyExposedValues({ loraName: "  " }).loraName).toBeUndefined();
    expect(pruneEmptyExposedValues({}).loraStrength).toBeUndefined();
  });
});

/* ── 负向词折进正向词（ISSUE #5042）────────────────────────────────────
 * 模型 / 工作流不接负向词（作者没连负向线）时，负向词改写成正向表述折进
 * 正向词一起下发；有落点时行为不变。 */
describe("负向词折进正向词（#5042）", () => {
  /** 只有正向词口、没有负向口的工作流（如 minimax H3 文生图）。 */
  const IO_NO_NEGATIVE: WorkflowIOMap = {
    text: {
      direction: "input",
      kind: "widget",
      nodeId: "6",
      name: "text",
      label: "positive_prompt",
      type: "STRING",
      multiline: true,
      defaultValue: "a cat",
    },
  };

  it("负向词没有落点时改写折进正向词，不再报「负向词未生效」", () => {
    const res = buildEncapsulatedInputs({
      io: IO_NO_NEGATIVE,
      paramMap: wire("T2I", { prompt: "text" }),
      mode: "T2I",
      values: { prompt: "一只猫", negativePrompt: "低质量，模糊，文字" },
    });
    expect(valueOf(res.workflowInputs, "text")).toBe("一只猫，无低质量，无模糊，无文字");
    expect(res.unmatched).not.toContain("negative");
  });

  it("作者显式断开负向线（null）同样算「没有落点」，照折", () => {
    const res = buildEncapsulatedInputs({
      io: IO_NO_NEGATIVE,
      paramMap: wire("T2I", { prompt: "text", negative: null }),
      mode: "T2I",
      values: { prompt: "一只猫", negativePrompt: "文字、水印" },
    });
    expect(valueOf(res.workflowInputs, "text")).toBe("一只猫，无文字，无水印");
  });

  it("负向词有落点时行为不变（原样落到负向口，正向词不折）", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire("T2I", { prompt: "text", negative: "negative" }),
      mode: "T2I",
      values: { prompt: "一只猫", negativePrompt: "低质量" },
    });
    expect(valueOf(res.workflowInputs, "text")).toBe("一只猫");
    /* 负向口的 pin 名也是 text（nodeId 7），按节点分辨。 */
    const landed = res.workflowInputs.find((i) => i.nodeId === "7");
    expect(landed?.value).toBe("低质量");
  });

  it("正向词自己也没落点时不折：负向词如实进 unmatched（不静默丢）", () => {
    const res = buildEncapsulatedInputs({
      io: IO_NO_NEGATIVE,
      paramMap: wire("T2I", {}),
      mode: "T2I",
      values: { prompt: "一只猫", negativePrompt: "低质量" },
    });
    expect(res.unmatched).toContain("negative");
    expect(res.workflowInputs).toHaveLength(0);
  });

  it("negativeAsPositiveText：按中英文分隔符切项、去空白、逐项加「无」；切不出项给空串", () => {
    expect(negativeAsPositiveText("低质量，模糊，文字")).toBe("无低质量，无模糊，无文字");
    expect(negativeAsPositiveText(" 文字 、 水印 ")).toBe("无文字，无水印");
    expect(negativeAsPositiveText("低质量,blurry;文字")).toBe("无低质量，无blurry，无文字");
    expect(negativeAsPositiveText("  ")).toBe("");
    expect(negativeAsPositiveText("，、")).toBe("");
  });
});

describe("blocked：比例口候选列表拿不到（COMBO options 缺失）", () => {
  it("封装结果如实带出 blocked 落点（拦下入队的判据）", () => {
    const io: WorkflowIOMap = {
      ar: {
        direction: "input",
        kind: "widget",
        nodeId: "19",
        name: "aspect_ratio",
        type: "COMBO",
      },
    };
    const res = buildEncapsulatedInputs({
      io,
      paramMap: wire("T2I", { "size-aspect": "ar" }),
      mode: "T2I",
      values: { size: sizeSpec({ ratio: "1:1" }) },
    });
    expect(res.blocked).toEqual([{ nodeId: "19", name: "aspect_ratio" }]);
    expect(res.workflowInputs.find((item) => item.name === "aspect_ratio")).toBeUndefined();
  });

  it("describeBlockedComboInputs：逐行给出节点号与口径，空清单给空串", () => {
    expect(describeBlockedComboInputs([{ nodeId: "19", name: "aspect_ratio" }])).toContain(
      "· 节点 19 的「aspect_ratio」输入：候选列表不可得",
    );
    expect(describeBlockedComboInputs([])).toBe("");
  });
});

describe("参考图端口缺失/槽位不足的阻断与结构化告警", () => {
  it("没有任何参考图口且传入参考图时阻断并点名", () => {
    expect(() =>
      buildEncapsulatedInputs({
        io: IO,
        paramMap: wire("T2I", { prompt: "text" }),
        mode: "T2I",
        values: { prompt: "x", referenceImages: ["a.png"], identityReferenceCount: 1 },
      }),
    ).toThrow(/没有参考图输入口/);
  });

  it("参考口数量少于身份参考数时阻断并点名", () => {
    const ioOneRef = {
      ...IO,
      ref1: { ...IO.initImage!, nodeId: "11" },
    };
    expect(() =>
      buildEncapsulatedInputs({
        io: ioOneRef,
        paramMap: wire("I2I", { prompt: "text", "reference-image": "ref1" }),
        mode: "I2I",
        contractIds: ["prompt", "negative", "reference-image", "size", "seed"],
        values: { prompt: "x", referenceImages: ["a.png", "b.png"], identityReferenceCount: 2 },
      }),
    ).toThrow(/放不下 2 个角色身份参考/);
  });

  it("参考图能落下时返回结构化 warningDetails（未生效项）", () => {
    const ioOneRef = {
      ...IO,
      ref1: { ...IO.initImage!, nodeId: "11" },
    };
    const res = buildEncapsulatedInputs({
      io: ioOneRef,
      paramMap: wire("I2I", { prompt: "text", "reference-image": "ref1" }),
      mode: "I2I",
      contractIds: ["prompt", "negative", "reference-image", "size", "seed"],
      values: { prompt: "x", referenceImages: ["a.png", "b.png"] },
    });
    expect(res.unmatched).toContain("reference-image");
    expect(
      res.warningDetails?.some(
        (d) => d.input === "reference-image" && d.reason.length > 0 && d.suggestion.length > 0,
      ),
    ).toBe(true);
  });
});

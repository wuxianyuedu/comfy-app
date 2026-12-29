import { describe, it, expect } from "vitest";
import {
  cliOutputNodeId,
  controlForEntry,
  ioLabel,
  isUploadPinName,
  mergeRefreshedDefaults,
  splitWorkflowIO,
  inferDimensionGroup,
  inferGroups,
  inferVideoGroup,
  parseRatioFromLabel,
  typeDisplay,
  defaultInputValues,
  workflowDefaultSizeSpec,
  type WorkflowIOMap,
  type WorkflowIOEntry,
  type EnrichedWidget,
} from "./workflow-io";
import { persistEnrichedWorkflowIO } from "~/lib/comfyui/workflow-detail-io";

/* ComfyUI 离线时保存的 workflowIO 不带 type，width/height 因此被
 * 判成 text，inferDimensionGroup 从不命中，「比例 + 清晰度」选择器整体消失。
 * 本文件锁定 type 缺失时的回退推断行为，防止该回归复发。 */

/** 构造一个 widget pin；省略 type 即模拟 IO 未富化的场景。 */
function pin(name: string, label: string, type?: string) {
  return {
    direction: "input" as const,
    kind: "widget" as const,
    nodeId: "7",
    name,
    label,
    ...(type !== undefined && type !== "" ? { type } : {}),
  };
}

/** 走真实的 splitWorkflowIO，保证用例覆盖的是运行时同一条链路。 */
function widgetsOf(...entries: Array<WorkflowIOEntry>): Array<EnrichedWidget> {
  const map: WorkflowIOMap = {};
  for (const entry of entries) {
    map[`${entry.nodeId}::widget::${entry.name}`] = entry;
  }
  return splitWorkflowIO(map).widgetInputs;
}

describe("controlForEntry — type 缺失时的回退推断", () => {
  it("width/height 无 type 时推断为 int，不再退化成 text", () => {
    expect(controlForEntry(pin("width", "宽度"))).toBe("int");
    expect(controlForEntry(pin("height", "高度"))).toBe("int");
  });

  it("aspect_ratio 无 type 时推断为 text，由 DimensionControl 接管", () => {
    expect(controlForEntry(pin("aspect_ratio", "宽高比"))).toBe("text");
  });

  it("aspect_ratio 带 options 时推断为 select", () => {
    const entry = {
      ...pin("aspect_ratio", "宽高比"),
      options: ["1:1", "16:9"],
    };
    expect(controlForEntry(entry)).toBe("select");
  });

  it("megapixels 无 type 时推断为 float", () => {
    expect(controlForEntry(pin("megapixels", "百万像素"))).toBe("float");
  });

  it("数字 defaultValue 优先于名称推断", () => {
    expect(controlForEntry({ ...pin("foo", "自定义"), defaultValue: 3 })).toBe("int");
    expect(controlForEntry({ ...pin("foo", "自定义"), defaultValue: 1.5 })).toBe("float");
  });

  it("显式声明的 STRING 不受回退影响（提示词仍是 text）", () => {
    expect(controlForEntry(pin("text", "正向提示词", "STRING"))).toBe("text");
  });

  it("显式声明的 INT / FLOAT 仍走既有分支", () => {
    expect(controlForEntry(pin("steps", "步数", "INT"))).toBe("int");
    expect(controlForEntry(pin("cfg", "引导系数", "FLOAT"))).toBe("float");
  });

  it("无 type 且名称无数字语义时仍回落 text", () => {
    expect(controlForEntry(pin("text", "正向提示词"))).toBe("text");
  });
});

describe("inferDimensionGroup — 两种形态", () => {
  it("W/H 形态：无 type 也能命中（回归：组合选择器消失）", () => {
    const group = inferDimensionGroup(widgetsOf(pin("width", "宽度"), pin("height", "高度")));
    expect(group).not.toBeNull();
    expect(group?.width?.ioKey).toBe("7::widget::width");
    expect(group?.height?.ioKey).toBe("7::widget::height");
    expect(group?.aspect).toBeUndefined();
    expect(group?.megapixels).toBeUndefined();
  });

  it("宽高比 + 百万像素形态（ResolutionSelector 类节点）", () => {
    const group = inferDimensionGroup(
      widgetsOf(pin("aspect_ratio", "宽高比"), pin("megapixels", "百万像素")),
    );
    expect(group).not.toBeNull();
    expect(group?.aspect?.ioKey).toBe("7::widget::aspect_ratio");
    expect(group?.megapixels?.ioKey).toBe("7::widget::megapixels");
    expect(group?.width).toBeUndefined();
    expect(group?.height).toBeUndefined();
  });

  it("W/H 齐备时优先于 宽高比/百万像素 形态", () => {
    const group = inferDimensionGroup(
      widgetsOf(
        pin("width", "宽度"),
        pin("height", "高度"),
        pin("aspect_ratio", "宽高比"),
        pin("megapixels", "百万像素"),
      ),
    );
    expect(group?.width?.name).toBe("width");
  });

  it("只有 width 缺 height 时不成立", () => {
    expect(inferDimensionGroup(widgetsOf(pin("width", "宽度")))).toBeNull();
  });

  it("只有 宽高比 缺 百万像素 时不成立", () => {
    expect(inferDimensionGroup(widgetsOf(pin("aspect_ratio", "宽高比")))).toBeNull();
  });
});

describe("inferVideoGroup — 同 ioKey 防撞（ISSUE #4927）", () => {
  /** 现场形状：同一节点上两个同名 pin（同 ioKey），分别被标成「时长」「比例」。
   *  workflowIO 的 map 按 ioKey 收敛时不会出现这种重复，但动态表单沿图构建的
   *  widget 清单会 —— 这正是 VideoControl 渲染出重复 React key 的现场。 */
  const durationPin: EnrichedWidget = {
    ...pin("value_1", "时长"),
    control: "text",
    ioKey: "105::widget::value_1",
  };
  const aspectPin: EnrichedWidget = {
    ...pin("value_1", "比例"),
    control: "text",
    ioKey: "105::widget::value_1",
  };

  it("同 ioKey 的「时长 / 比例」两 pin：整组不认，不再产出重复 key 的分组", () => {
    expect(inferVideoGroup([durationPin, aspectPin])).toBeNull();
  });

  it("一个 pin 同时命中「时长」与「比例」关键字：同样整组不认", () => {
    const both: EnrichedWidget = {
      ...pin("value_1", "时长比例"),
      control: "text",
      ioKey: "105::widget::value_1",
    };
    expect(inferVideoGroup([both])).toBeNull();
  });

  it("比例与画质撞同一个 pin：画质让位，组里只有 时长 + 比例，不产重复 ioKey", () => {
    const length: EnrichedWidget = {
      ...pin("frames", "帧数"),
      control: "text",
      ioKey: "7::widget::frames",
    };
    const ratioQuality: EnrichedWidget = {
      ...pin("value_1", "比例清晰"),
      control: "text",
      ioKey: "7::widget::value_1",
    };
    const group = inferVideoGroup([length, ratioQuality]);
    expect(group).not.toBeNull();
    expect(group?.length?.ioKey).toBe("7::widget::frames");
    expect(group?.aspect?.ioKey).toBe("7::widget::value_1");
    expect(group?.quality).toBeUndefined();
  });

  it("回归：时长 / 比例 / 画质 三个不同 pin 照常成组", () => {
    const group = inferVideoGroup(
      widgetsOf(pin("frames", "帧数"), pin("aspect_ratio", "宽高比"), pin("quality", "画质")),
    );
    expect(group).not.toBeNull();
    expect(group?.length?.ioKey).toBe("7::widget::frames");
    expect(group?.aspect?.ioKey).toBe("7::widget::aspect_ratio");
    expect(group?.quality?.ioKey).toBe("7::widget::quality");
  });
});

describe("inferGroups — groupedKeys 覆盖两种形态", () => {
  it("W/H 形态两个 pin 都进入 groupedKeys，不会在表单里重复渲染", () => {
    const { groupedKeys } = inferGroups(widgetsOf(pin("width", "宽度"), pin("height", "高度")));
    expect([...groupedKeys].sort()).toEqual(["7::widget::height", "7::widget::width"]);
  });

  it("宽高比 + 百万像素形态同样进入 groupedKeys", () => {
    const { groupedKeys } = inferGroups(
      widgetsOf(pin("aspect_ratio", "宽高比"), pin("megapixels", "百万像素")),
    );
    expect([...groupedKeys].sort()).toEqual(["7::widget::aspect_ratio", "7::widget::megapixels"]);
  });

  it("无组合时不产出 groupedKeys", () => {
    const { dimension, video, groupedKeys } = inferGroups(widgetsOf(pin("text", "提示词")));
    expect(dimension).toBeNull();
    expect(video).toBeNull();
    expect(groupedKeys.size).toBe(0);
  });
});

describe("parseRatioFromLabel", () => {
  it("解析带英文后缀的 COMBO 标签", () => {
    expect(parseRatioFromLabel("16:9 (Widescreen)")).toBeCloseTo(16 / 9);
    expect(parseRatioFromLabel("1:1 (Square)")).toBeCloseTo(1);
  });

  it("解析裸比例与乘号写法", () => {
    expect(parseRatioFromLabel("9:16")).toBeCloseTo(9 / 16);
    expect(parseRatioFromLabel("1920x1080")).toBeCloseTo(16 / 9);
  });

  it("无法识别时返回 null", () => {
    expect(parseRatioFromLabel("自动")).toBeNull();
    expect(parseRatioFromLabel("")).toBeNull();
  });
});

describe("splitWorkflowIO — kind 决定分组，客户端无 legacy 特判", () => {
  /* 服务端 enrichment（workflow-detail-io.ts）自动把带可编辑控件的旧
   * kind:"param" 迁移为 "widget"，客户端 splitWorkflowIO 只按 kind 分组，
   * 不再需要 promoteLegacyParams 之类的兼容逻辑。 */
  const entry = (kind: string, name: string, type?: string): WorkflowIOEntry => ({
    direction: "input",
    kind,
    nodeId: "7",
    name,
    ...(type !== undefined && type !== "" ? { type } : {}),
  });

  it("kind=param 一律归 wireInputs（连线端口行）", () => {
    const map: WorkflowIOMap = {
      "7::param::seed": entry("param", "seed", "INT"),
      "7::param::model": entry("param", "model", "MODEL"),
    };
    const { wireInputs, widgetInputs } = splitWorkflowIO(map);
    expect(wireInputs).toHaveLength(2);
    expect(widgetInputs).toHaveLength(0);
  });

  it("kind=widget 一律归 widgetInputs", () => {
    const map: WorkflowIOMap = {
      "7::widget::seed": entry("widget", "seed", "INT"),
      "7::widget::prompt": entry("widget", "prompt", "STRING"),
    };
    const { wireInputs, widgetInputs } = splitWorkflowIO(map);
    expect(widgetInputs).toHaveLength(2);
    expect(widgetInputs[0]?.control).toBe("int");
    expect(wireInputs).toHaveLength(0);
  });
});

describe("mergeRefreshedDefaults — IO 默认值刷新（保覆盖，ISSUE #288）", () => {
  /* 返回 null 表示「一个键都不用改，沿用当前值」——调用方据此跳过 setState。
   * 测试统一过一遍 resolve，断言的是最终落在表单里的值。 */
  const resolve = (
    current: Record<string, unknown>,
    baseline: Record<string, unknown>,
    fresh: Record<string, unknown>,
  ) => mergeRefreshedDefaults(current, baseline, fresh) ?? current;

  it("未覆盖的参数跟着新默认值刷新", () => {
    expect(resolve({ steps: 20 }, { steps: 20 }, { steps: 30 })).toEqual({
      steps: 30,
    });
  });

  it("用户已覆盖的参数保持用户的值", () => {
    expect(mergeRefreshedDefaults({ steps: 8 }, { steps: 20 }, { steps: 30 })).toBeNull();
    expect(resolve({ steps: 8 }, { steps: 20 }, { steps: 30 })).toEqual({
      steps: 8,
    });
  });

  it("同一张表里混合覆盖与未覆盖 —— 各自按自己的语义处理", () => {
    const current = { steps: 8, cfg: 7, prompt: "旧提示词" };
    const baseline = { steps: 20, cfg: 7, prompt: "旧提示词" };
    const fresh = { steps: 30, cfg: 9, prompt: "新提示词" };
    expect(resolve(current, baseline, fresh)).toEqual({
      steps: 8, // 用户改成 8，保持
      cfg: 9, // 未覆盖，刷新
      prompt: "新提示词", // 未覆盖，刷新
    });
  });

  it("用户把值改回默认值时仍判定为未覆盖（按值比较的固有取舍）", () => {
    expect(mergeRefreshedDefaults({ steps: 20 }, { steps: 20 }, { steps: 30 })).toEqual({
      steps: 30,
    });
  });

  it("新暴露的 pin（基线里没有）直接采用默认值", () => {
    expect(resolve({}, {}, { seed: 42 })).toEqual({ seed: 42 });
  });

  it("被取消勾选的 pin 从值表里摘掉", () => {
    expect(resolve({ steps: 8, gone: 1 }, { steps: 20, gone: 1 }, { steps: 20 })).toEqual({
      steps: 8,
    });
  });

  it("没有任何键需要变更时返回 null（调用方跳过 setState）", () => {
    expect(mergeRefreshedDefaults({ steps: 8 }, { steps: 20 }, { steps: 20 })).toBeNull();
  });

  it("值未被改动时不触发无谓更新", () => {
    const shared = { url: "a.png" };
    expect(mergeRefreshedDefaults({ img: shared }, { img: shared }, { img: shared })).toBeNull();
  });
});

describe("controlForEntry — 图片上传位（IMAGEUPLOAD / IMAGE / MASK）", () => {
  it("IMAGEUPLOAD 就是上传控件，不再退化成纯文本", () => {
    expect(controlForEntry(pin("upload", "选择文件上传", "IMAGEUPLOAD"))).toBe("image");
  });

  it("IMAGE / MASK 仍渲染上传控件", () => {
    expect(controlForEntry(pin("image", "图像", "IMAGE"))).toBe("image");
    expect(controlForEntry(pin("mask", "遮罩", "MASK"))).toBe("image");
  });

  it("上传位声明成 STRING 时按 pin 名兜底为上传控件", () => {
    expect(controlForEntry(pin("upload", "选择文件上传", "STRING"))).toBe("image");
  });

  it("结果槽 pin 名 `image` 不会因兜底变成上传按钮", () => {
    /* LoadImage 的 `image` 是上传结果（COMBO 文件名），上传按钮属于 `upload`。 */
    expect(controlForEntry(pin("image", "图像", "COMBO"))).toBe("text");
  });

  it("厂商自定义类型带标量时仍可编辑，不退化成只接受连线", () => {
    expect(
      controlForEntry({
        ...pin("audio_file", "音频文件", "AUDIOFILE"),
        defaultValue: "",
      }),
    ).toBe("text");
  });
});

describe("isUploadPinName", () => {
  it("命中 upload / filePicker 命名", () => {
    expect(isUploadPinName({ name: "upload" })).toBe(true);
    expect(isUploadPinName({ name: "first_frame_upload" })).toBe(true);
    expect(isUploadPinName({ name: "filePicker" })).toBe(true);
  });

  it("普通参数名不命中", () => {
    expect(isUploadPinName({ name: "image" })).toBe(false);
    expect(isUploadPinName({ name: "text" })).toBe(false);
  });
});

describe("typeDisplay — type 是什么就显示什么", () => {
  it("声明的类型原样大写展示（含 IMAGEUPLOAD 这类自定义类型）", () => {
    expect(typeDisplay("IMAGEUPLOAD")).toBe("IMAGEUPLOAD");
    expect(typeDisplay("combo")).toBe("COMBO");
    expect(typeDisplay("MASK")).toBe("MASK");
  });

  it("没有类型时才回退", () => {
    expect(typeDisplay(undefined, "STRING")).toBe("STRING");
    expect(typeDisplay("", "INT")).toBe("INT");
    expect(typeDisplay(undefined)).toBe("*");
  });
});

describe("ioLabel — 撞名判定不认机器别名（ISSUE #349）", () => {
  /** 封装槽位条目：机器槽位名 + 作者业务名（服务端富化后的形状）。 */
  function wrapperSeed(extra?: Partial<WorkflowIOEntry>): EnrichedWidget {
    return {
      direction: "input",
      kind: "widget",
      nodeId: "1512",
      name: "value_1",
      label: "Seed",
      ioKey: "1512::widget::value_1",
      control: "int",
      ...extra,
    };
  }

  it("同一 pin 的派生拷贝不算撞名（行按模式叠加 seedMode 时名字不许掉回别名）", () => {
    const original = wrapperSeed();
    const rowCopy = { ...original, seedMode: "increment" };
    /* 行渲染用的拷贝 + 全量表里的原件：同一个 pin 的两份记录，必须都显示 Seed。 */
    expect(
      ioLabel(rowCopy, [
        original,
        {
          ...wrapperSeed(),
          ioKey: "23::widget::image",
          nodeId: "23",
          name: "image",
          label: "首帧图",
        },
      ]),
    ).toBe("Seed");
    expect(ioLabel(original, [rowCopy])).toBe("Seed");
  });

  it("没有 ioKey 时按「节点 + 方向 + 槽位名」认出同一个 pin", () => {
    const original = wrapperSeed();
    /* SAFETY: 类型断言已复核 */
    delete (original as { ioKey?: string }).ioKey;
    const copy = { ...original, required: true };
    expect(ioLabel(copy, [original])).toBe("Seed");
  });

  it("不同 pin 真撞名时用 name 区分（保持既有行为）", () => {
    /* SAFETY: 类型断言已复核 */
    const first = {
      direction: "input",
      kind: "param",
      nodeId: "1",
      name: "inputImage",
      label: "图像",
      ioKey: "1::param::inputImage",
      control: "link",
    } as EnrichedWidget;
    /* SAFETY: 类型断言已复核 */
    const second = {
      direction: "input",
      kind: "param",
      nodeId: "2",
      name: "outputImage",
      label: "图像",
      ioKey: "2::param::outputImage",
      control: "link",
    } as EnrichedWidget;
    expect(ioLabel(first, [first, second])).toBe("inputImage");
    expect(ioLabel(second, [first, second])).toBe("outputImage");
  });

  it("撞名时区分标记绝不使用封装槽位的机器别名：改用宿主标题", () => {
    const seed = wrapperSeed({ nodeTitle: "Checkpoint settings" });
    /* SAFETY: 类型断言已复核 */
    const homonym = {
      direction: "input",
      kind: "widget",
      nodeId: "9",
      name: "value_9",
      label: "Seed",
      ioKey: "9::widget::value_9",
      control: "int",
    } as EnrichedWidget;
    /* 两条都叫 Seed：不能把 value_1 露出来，用「Seed · 宿主标题」区分。 */
    expect(ioLabel(seed, [seed, homonym])).toBe("Seed · Checkpoint settings");
  });

  it("撞名且没有宿主标题时保留作者命名，不退化成 value_1", () => {
    const seed = wrapperSeed();
    /* SAFETY: 类型断言已复核 */
    const homonym = {
      direction: "input",
      kind: "widget",
      nodeId: "9",
      name: "value_9",
      label: "Seed",
      ioKey: "9::widget::value_9",
      control: "int",
    } as EnrichedWidget;
    expect(ioLabel(seed, [seed, homonym])).toBe("Seed");
  });
});

describe("controlForEntry — 与分组判据同口径（fix 2）", () => {
  it("wrapper 槽位 value_1 + 中文标签「宽度」无 type 也能推断 int", () => {
    /* 这条正是「DimensionControl 消失」回归的中文侧：分组判据 isDimWidth 认
     * 「宽度」，控件推断原先只认英文整词 → 这里必须和分组同口径，否则
     * 控件认不出 int → 组合选择器条件不满足 → 不出现。 */
    expect(controlForEntry(pin("value_1", "宽度"))).toBe("int");
  });
  it("wrapper 槽位 value_1 + 中文标签「高度」无 type 也能推断 int", () => {
    expect(controlForEntry(pin("value_1", "高度"))).toBe("int");
  });
  it("宽高比中文标签「比例」无 type 走 text（有候选则 select）", () => {
    expect(controlForEntry(pin("ratio", "比例"))).toBe("text");
  });
});

describe("splitWorkflowIO — controlInferred 标记（fix 3）", () => {
  it("无 type 的条目被标记为推断控件", () => {
    const [w] = widgetsOf(pin("width", "宽度"));
    expect(w!.control).toBe("int");
    expect(w!.controlInferred).toBe(true);
  });
  it("声明了 type 的条目不是推断控件", () => {
    const [w] = widgetsOf(pin("steps", "步数", "INT"));
    expect(w!.control).toBe("int");
    expect(w!.controlInferred).toBe(false);
  });
});

describe("defaultInputValues — 推断出的数值控件不许造默认值（fix 1）", () => {
  it("无 type 的数值控件不下发任何键（避免离线时静默下发猜出的数字）", () => {
    const map: WorkflowIOMap = { "7::widget::width": pin("width", "宽度") };
    const values = defaultInputValues(map);
    expect(values).not.toHaveProperty("7::widget::width");
  });
  it("声明了 INT 的数值控件照旧给 numericBounds 默认值", () => {
    const map: WorkflowIOMap = {
      "7::widget::steps": pin("steps", "步数", "INT"),
    };
    const values = defaultInputValues(map);
    expect(values["7::widget::steps"]).toBe(1); // numericBounds("steps").min
  });
  it("无 type 的文本控件仍给空串（供必填校验；payload 会过滤空串）", () => {
    const map: WorkflowIOMap = { "7::widget::text": pin("text", "提示词") };
    const values = defaultInputValues(map);
    expect(values["7::widget::text"]).toBe("");
  });
});

describe("defaultInputValues — 图片口不播种图内默认值", () => {
  /** LoadImage 的图内默认值是一个服务器文件名（常见的就是 `image`）。 */
  const uploadPin = (): WorkflowIOEntry => ({
    ...pin("upload", "首帧图", "IMAGEUPLOAD"),
    defaultValue: "image",
  });

  it("那个文件名不当「用户已选」：播种空串", () => {
    const map: WorkflowIOMap = { "7::widget::upload": uploadPin() };
    expect(defaultInputValues(map)["7::widget::upload"]).toBe("");
  });

  it("键必须仍在：默认值刷新不会把用户上传的那张图当成「被摘掉的 pin」删掉", () => {
    const map: WorkflowIOMap = { "7::widget::upload": uploadPin() };
    const merged = mergeRefreshedDefaults(
      { "7::widget::upload": "mine.png" },
      { "7::widget::upload": "" },
      defaultInputValues(map),
    );
    /* null = 没有任何键需要改动，用户的值原样留在表单里。 */
    expect(merged).toBeNull();
  });
});

describe("persistEnrichedWorkflowIO — 保存时固化类型（fix 4）", () => {
  it("用图内字面量补全缺失 type，并保留已声明的条目", () => {
    const graph = { "7": { inputs: { seed: 42 } } };
    const out = persistEnrichedWorkflowIO(graph, {
      "7::widget::seed": pin("seed", "随机种"),
      "7::widget::steps": pin("steps", "步数", "INT"),
    });
    expect(out["7::widget::seed"]?.type).toBe("INT");
    expect(out["7::widget::seed"]?.defaultValue).toBe(42);
    expect(out["7::widget::steps"]?.type).toBe("INT");
  });
  it("图内字符串值不替 COMBO/STRING 下结论（留待 GET 富化）", () => {
    const graph = { "7": { inputs: { ckpt_name: "sd_xl.safetensors" } } };
    const out = persistEnrichedWorkflowIO(graph, {
      "7::widget::ckpt_name": pin("ckpt_name", "模型"),
    });
    // 字符串无法区分 STRING 与 COMBO，这里不写 type，让 GET 富化接管。
    expect(out["7::widget::ckpt_name"]?.type).toBeUndefined();
    expect(out["7::widget::ckpt_name"]?.defaultValue).toBe("sd_xl.safetensors");
  });
});

describe("cliOutputNodeId（#4189 部分执行的目标 id）", () => {
  it("顶层条目就是 nodeId", () => {
    expect(cliOutputNodeId({ nodeId: "9" })).toBe("9");
  });
  it("子图内部条目拼成 宿主id:内部id（comfy-cli 展开后的运行期 id）", () => {
    expect(cliOutputNodeId({ nodeId: "1670", hostNodeId: "4" })).toBe("4:1670");
  });
});

describe("workflowDefaultSizeSpec — 图内默认尺寸（ISSUE #4550）", () => {
  /** 暴露面用例的最小 io 组装：widget 输入挂到节点 7。 */
  function ioOf(...entries: Array<WorkflowIOEntry>): WorkflowIOMap {
    const map: WorkflowIOMap = {};
    for (const entry of entries) {
      map[`7::widget::${entry.name}`] = entry;
    }
    return map;
  }

  it("暴露面：比例 + 像素 (+ 倍数) 的图内默认收窄成 SizeSpec", () => {
    const spec = workflowDefaultSizeSpec({
      io: ioOf(
        { ...pin("aspect_ratio", "宽高比", "COMBO"), defaultValue: "1:1" },
        { ...pin("megapixels", "百万像素", "FLOAT"), defaultValue: 4 },
        { ...pin("multiple", "倍数", "INT"), defaultValue: 32 },
      ),
    });
    expect(spec).toEqual({ ratio: "1:1 正方", clarity: "4M", multiple: 32 });
  });

  it("暴露面：模式覆盖层的默认值压过图内值（与表单播种同一口径）", () => {
    const aspect = {
      ...pin("aspect_ratio", "宽高比", "COMBO"),
      defaultValue: "1:1",
      modeOverrides: { I2I: { defaultValue: "16:9" } },
    };
    const io = ioOf(aspect, { ...pin("megapixels", "百万像素", "FLOAT"), defaultValue: 4 });
    expect(workflowDefaultSizeSpec({ io, mode: "I2I" })?.ratio).toBe("16:9 横屏");
    expect(workflowDefaultSizeSpec({ io })?.ratio).toBe("1:1 正方");
  });

  it("暴露面：width + height 形态经 sizeSpecFromDims 反推", () => {
    const spec = workflowDefaultSizeSpec({
      io: ioOf(
        { ...pin("width", "宽度", "FLOAT"), defaultValue: 1024 },
        { ...pin("height", "高度", "FLOAT"), defaultValue: 1024 },
      ),
    });
    expect(spec).not.toBeNull();
    expect(spec?.ratio).toBe("1:1 正方");
  });

  it("RAW 图直读：暴露面没给尺寸口时从 widgets_values 取图内默认（MiniMax H3 现场）", () => {
    const rawJson = {
      nodes: [
        {
          id: 14,
          type: "Mini Max H3Image Conditioning",
          inputs: [
            { name: "enable_PE", type: "BOOLEAN", widget: { name: "enable_PE" } },
            { name: "seed", type: "INT", widget: { name: "seed" } },
            { name: "aspect_ratio", type: "COMBO", widget: { name: "aspect_ratio" } },
            { name: "megapixels", type: "FLOAT", widget: { name: "megapixels" } },
            { name: "multiple", type: "INT", widget: { name: "multiple" } },
          ],
          widgets_values: [true, 0, "1:1", 4, 32],
        },
      ],
    };
    /* 暴露面为空（多数工作流没暴露尺寸口）——初值来自图内控件值。 */
    expect(workflowDefaultSizeSpec({ io: {}, rawJson })).toEqual({
      ratio: "1:1 正方",
      clarity: "4M",
      multiple: 32,
    });
    expect(workflowDefaultSizeSpec({ rawJson })).toEqual({
      ratio: "1:1 正方",
      clarity: "4M",
      multiple: 32,
    });
  });

  it("RAW 图直读：width + height 形态同样认（经典「比例 + 清晰度」节点）", () => {
    const rawJson = {
      nodes: [
        {
          id: 3,
          type: "EmptyLatentImage",
          inputs: [
            { name: "width", type: "INT", widget: { name: "width" } },
            { name: "height", type: "INT", widget: { name: "height" } },
            { name: "batch_size", type: "INT", widget: { name: "batch_size" } },
          ],
          widgets_values: [1024, 1024, 1],
        },
      ],
    };
    expect(workflowDefaultSizeSpec({ rawJson })?.ratio).toBe("1:1 正方");
  });

  it("认不出 → null（没有尺寸组 / 关键值缺失或非法），不冒充图内默认", () => {
    expect(workflowDefaultSizeSpec({ io: ioOf(pin("seed", "种子", "INT")) })).toBeNull();
    expect(workflowDefaultSizeSpec({ rawJson: { nodes: [] } })).toBeNull();
    expect(workflowDefaultSizeSpec({ rawJson: "垃圾" })).toBeNull();
    expect(
      workflowDefaultSizeSpec({
        io: ioOf({ ...pin("aspect_ratio", "宽高比", "COMBO") }),
        rawJson: { nodes: [] },
      }),
    ).toBeNull();
    expect(
      workflowDefaultSizeSpec({
        io: ioOf(
          { ...pin("aspect_ratio", "宽高比", "COMBO"), defaultValue: "" },
          { ...pin("megapixels", "百万像素", "FLOAT"), defaultValue: 4 },
        ),
      }),
    ).toBeNull();
    expect(
      workflowDefaultSizeSpec({
        io: ioOf(
          { ...pin("aspect_ratio", "宽高比", "COMBO"), defaultValue: "1:1" },
          { ...pin("megapixels", "百万像素", "FLOAT") },
        ),
      }),
    ).toBeNull();
  });

  it("倍数缺失 / 非法回默认对齐档，比例与像素照常收窄", () => {
    const spec = workflowDefaultSizeSpec({
      io: ioOf(
        { ...pin("aspect_ratio", "宽高比", "COMBO"), defaultValue: "16:9" },
        { ...pin("megapixels", "百万像素", "FLOAT"), defaultValue: 2 },
      ),
    });
    expect(spec?.clarity).toBe("2M");
    expect(typeof spec?.multiple).toBe("number");
  });
});

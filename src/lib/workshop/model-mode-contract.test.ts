import { describe, expect, it } from "vitest";

import { exposedParamDisplayLabel } from "~/lib/workflow/workflow-exposed-params";
import { ALL_WORKFLOW_TYPES } from "~/lib/workflow/workflow-types";
import {
  adapterInputsFromContract,
  ALL_CONTRACT_MODES,
  configuredModeContracts,
  contractControlFor,
  contractToStatusEntries,
  customInputKindOf,
  derivedModeContract,
  isCustomContractInputId,
  isModeContractInputId,
  modeContractEntries,
  modeContractInputIdLabel,
  modeContractInputLabel,
  modeContractSignature,
  isContractInputLabelTaken,
  duplicateContractInputLabels,
  moveContractInput,
  moveContractInputTo,
  nextCustomInputId,
  nextReferenceImageId,
  parseModeContracts,
  referenceImageSlotIndex,
  setContractInputsRequired,
  type ModeContract,
  type ModeContractInputId,
} from "./model-mode-contract";
import { parseRemoteModeAdapters, WORKSHOP_INPUT_TYPES } from "./remote-model-adapter";

/** 工作流库里所有「生成类」模式（契约编辑器只对它们开放）。 */
const GENERATIVE_MODES = ALL_WORKFLOW_TYPES.filter((t) => t.isGenerative).map((t) => t.code);

describe("模式契约口 id 值域", () => {
  it("内置默认契约的每个口都被 isModeContractInputId 接受", () => {
    // 回归：modeContractsSave 曾按**适配器侧**的 WORKSHOP_INPUT_TYPES 校验契约口，
    // 保存含「尺寸 / 参考图」的契约直接被 zod 打回：
    //   报错原文形如：expected one of "prompt" | "negative" | "aspect-ratio" …
    const seen = new Set<string>();
    for (const mode of GENERATIVE_MODES) {
      for (const id of derivedModeContract(mode).inputs) {
        seen.add(id);
        expect(isModeContractInputId(id), `${mode} 的口 ${id}`).toBe(true);
      }
    }
    expect(seen.has("size")).toBe(true);
    expect(seen.has("reference-image")).toBe(true);
  });

  it("两套 id 互不接受：适配器侧的细分类型不会混进契约", () => {
    const bothSides = ["prompt", "negative", "first-frame", "last-frame", "duration", "seed"];
    for (const t of WORKSHOP_INPUT_TYPES) {
      if (bothSides.includes(t.type)) {
        continue;
      }
      expect(isModeContractInputId(t.type), t.type).toBe(false);
    }
  });

  it("带序号的参考图口合法，可取出序号", () => {
    expect(isModeContractInputId("reference-image-2")).toBe(true);
    expect(referenceImageSlotIndex("reference-image-2")).toBe(2);
    expect(referenceImageSlotIndex("reference-image")).toBe(0);
    expect(isModeContractInputId("")).toBe(false);
  });

  it("参考图不设数量上限：下一个槽依次 reference-image / -2 / -3", () => {
    expect(nextReferenceImageId([])).toBe("reference-image");
    expect(nextReferenceImageId(["prompt", "size"])).toBe("reference-image");
    expect(nextReferenceImageId(["prompt", "reference-image", "size"])).toBe("reference-image-2");
    expect(nextReferenceImageId(["reference-image", "reference-image-2"])).toBe(
      "reference-image-3",
    );
  });

  it("时长口：视频模式内置契约带，生图模式不带", () => {
    expect(isModeContractInputId("duration")).toBe(true);
    expect(derivedModeContract("I2V").inputs).toContain("duration");
    expect(derivedModeContract("T2V").inputs).toContain("duration");
    expect(derivedModeContract("T2I").inputs).not.toContain("duration");
  });

  it("音视频三模式（#4999）：契约逐字对照各自的视频姊妹档，category 归 video", () => {
    expect(ALL_CONTRACT_MODES).toContain("T2VA");
    expect(ALL_CONTRACT_MODES).toContain("FLF2VA");
    expect(ALL_CONTRACT_MODES).toContain("R2VA");
    /* T2VA 与 T2V 同口；FLF2VA 与 FLF2V 同口（首尾帧都在）；R2VA 与 R2V 同口
     * （图像口沿用 R2V 的 first-frame 通道）。 */
    expect(derivedModeContract("T2VA").inputs).toEqual(derivedModeContract("T2V").inputs);
    expect(derivedModeContract("T2VA").required).toEqual(derivedModeContract("T2V").required);
    expect(derivedModeContract("FLF2VA").inputs).toEqual(derivedModeContract("FLF2V").inputs);
    expect(derivedModeContract("FLF2VA").inputs).toContain("first-frame");
    expect(derivedModeContract("FLF2VA").inputs).toContain("last-frame");
    expect(derivedModeContract("R2VA").inputs).toEqual(derivedModeContract("R2V").inputs);
    expect(derivedModeContract("R2VA").required).toEqual(derivedModeContract("R2V").required);
    /* 三个模式都归视频用途（category 由工作流类型表按模式查得）。 */
    for (const code of ["T2VA", "FLF2VA", "R2VA"]) {
      expect(ALL_WORKFLOW_TYPES.find((t) => t.code === code)?.category).toBe("video");
      expect(ALL_WORKFLOW_TYPES.find((t) => t.code === code)?.isGenerative).toBe(true);
    }
  });

  it("契约往返不丢口（含带序号的参考图）", () => {
    const input = GENERATIVE_MODES.map((m) => derivedModeContract(m));
    const round = parseModeContracts(JSON.parse(JSON.stringify(input)));
    expect(round).toEqual(input);
  });

  it("契约口渲染成工坊控件：第 2 张参考图标成「参考图 2」，仍是图片控件", () => {
    const entries = contractToStatusEntries({
      mode: "I2I",
      inputs: ["prompt", "size", "reference-image", "reference-image-2"],
    });
    expect(entries.map((e) => e.control)).toEqual(["text", "size", "image", "image"]);
    expect(entries[3]?.label).toBe("参考图 2");
  });
});

describe("模式契约的「尺寸」口与统一尺寸口径一致", () => {
  it("尺寸口的展示名写明两类表达是「或」的关系（比例 + 分辨率 / (百万像素 + 倍数)）", () => {
    const label = modeContractInputLabel("size");
    expect(label).toContain("分辨率");
    expect(label).toContain("百万像素");
    expect(label).toContain("倍数");
    /* 斜杠标「或」：分辨率与「百万像素 + 倍数」是两类等价写法，任选其一。
     * 此前用「·」并列，看起来像要同时给四样（比例 / 分辨率 / 百万像素 / 倍数）。 */
    expect(label).toContain("分辨率 /");
    expect(label).not.toContain("·");
  });

  it("契约的 size 口在适配器层展开成「比例 + 百万像素 + 倍数」三行", () => {
    /* 用户口径：需要「比例 + 百万像素 + 倍数」的工作流直接收这三个值；
     *  远端接口的请求体字段名由这三行各自映射。 */
    const rows = adapterInputsFromContract({
      mode: "T2I",
      inputs: ["prompt", "size"],
    });
    expect(rows).toEqual([
      { type: "prompt", field: "prompt" },
      { type: "aspect-ratio", field: "aspect_ratio" },
      { type: "megapixels", field: "megapixels" },
      { type: "multiple", field: "multiple" },
    ]);
  });

  it("multiple 是适配器侧的细分类型，不混进契约口 id 值域", () => {
    expect(WORKSHOP_INPUT_TYPES.map((t) => t.type)).toContain("multiple");
    expect(isModeContractInputId("multiple")).toBe(false);
  });
});

describe("modeContractEntries：两个页签共读的那一份契约口清单", () => {
  it("未改过的模式回落内置默认（按模式：文生图 = 提示词 + 负向 + 尺寸 + 种子）", () => {
    const entries = modeContractEntries("T2I", []);
    expect(entries.map((e) => e.id)).toEqual(["prompt", "negative", "size", "seed"]);
    /* 展示名与契约表同一份（「尺寸」写明工坊控件的两类写法）。 */
    expect(entries.map((e) => e.label)).toEqual([
      exposedParamDisplayLabel("prompt"),
      exposedParamDisplayLabel("negative"),
      exposedParamDisplayLabel("size"),
      exposedParamDisplayLabel("seed"),
    ]);
  });

  it("用户改过的模式按注册表列口，但展示名仍取统一那一份", () => {
    const stored = parseModeContracts([{ mode: "T2I", inputs: ["prompt", "reference-image-2"] }]);
    const entries = modeContractEntries("t2i", stored);
    expect(entries.map((e) => e.id)).toEqual(["prompt", "reference-image-2"]);
    expect(entries[1]?.label).toBe(exposedParamDisplayLabel("reference-image-2"));
  });

  it("模式大小写不敏感（注册表按大写存）", () => {
    const stored = parseModeContracts([{ mode: "T2I", inputs: ["prompt"] }]);
    expect(modeContractEntries("t2i", stored).map((e) => e.id)).toEqual(["prompt"]);
  });
});

describe("自定义口：id 形状与序号", () => {
  it("id 把简单类型编进去：custom-<类型>-<序号>", () => {
    expect(isCustomContractInputId("custom-text-1")).toBe(true);
    expect(isCustomContractInputId("custom-image-2")).toBe(true);
    expect(isCustomContractInputId("custom-number-3")).toBe(true);
    expect(isCustomContractInputId("custom-foo-1")).toBe(false);
    expect(isModeContractInputId("custom-text-1")).toBe(true);
    expect(customInputKindOf("custom-number-7")).toBe("number");
    expect(customInputKindOf("prompt")).toBe(null);
  });

  it("序号在整个自定义口空间里递增（不是每种类型各排一列）", () => {
    expect(nextCustomInputId([], "text")).toBe("custom-text-1");
    const first: Array<ModeContractInputId> = ["prompt", "custom-text-1"];
    /* 下一个图片口拿 2 —— 与文本口共用序号空间，删掉一个再加不会立刻复用
     *  同一个 id（映射表按 id 存，复用会让旧落点线落到新口上）。 */
    expect(nextCustomInputId(first, "image")).toBe("custom-image-2");
    expect(nextCustomInputId([...first, "custom-image-2"], "text")).toBe("custom-text-3");
  });
});

describe("自定义口：往返与归一化", () => {
  const contract = {
    mode: "T2I",
    /* SAFETY: 类型断言已复核 */
    inputs: ["prompt", "custom-text-1", "size"] as Array<ModeContractInputId>,
    customInputs: [
      {
        /* SAFETY: 类型断言已复核 */
        id: "custom-text-1" as ModeContractInputId,
        label: "水彩风格",
        /* SAFETY: 类型断言已复核 */
        kind: "text" as const,
      },
    ],
  };

  it("定义与口一起往返（不丢名字 / 不丢类型）", () => {
    const round = parseModeContracts(JSON.parse(JSON.stringify([contract])));
    expect(round).toEqual([contract]);
  });

  it("没有定义的自定义口被丢弃（下游读不出名字与类型）", () => {
    const round = parseModeContracts([{ mode: "T2I", inputs: ["prompt", "custom-text-9"] }]);
    expect(round.map((c) => c.inputs)).toEqual([["prompt"]]);
  });

  it("空名的定义被丢弃，连带它的口", () => {
    const round = parseModeContracts([
      {
        mode: "T2I",
        inputs: ["prompt", "custom-text-1"],
        customInputs: [{ id: "custom-text-1", label: "  ", kind: "text" }],
      },
    ]);
    expect(round.map((c) => c.inputs)).toEqual([["prompt"]]);
    expect(round[0]?.customInputs).toBeUndefined();
  });

  it("类型以 id 里编的为准（kind 字段被改写成别的也不会走散）", () => {
    const round = parseModeContracts([
      {
        mode: "T2I",
        inputs: ["custom-image-1"],
        customInputs: [{ id: "custom-image-1", label: "风格图", kind: "text" }],
      },
    ]);
    expect(round[0]?.customInputs?.[0]?.kind).toBe("image");
  });

  it("展示名取作者填的名字；控件形态按类型给", () => {
    const entries = contractToStatusEntries(contract);
    expect(entries.map((e) => e.id)).toEqual(["prompt", "custom-text-1", "size"]);
    expect(entries[1]?.label).toBe("水彩风格");
    expect(entries[1]?.control).toBe("text");
    /* 不传定义时给中性兜底 —— 不落到「提示词」这类张冠李戴的措辞上。 */
    expect(modeContractInputIdLabel("custom-text-1")).toBe("自定义参数");
    expect(
      contractToStatusEntries({
        mode: "T2I",
        inputs: ["custom-image-1", "custom-number-2"],
        customInputs: [
          { id: "custom-image-1", label: "风格图", kind: "image" },
          { id: "custom-number-2", label: "强度", kind: "number" },
        ],
      }).map((e) => e.control),
    ).toEqual(["image", "number"]);
  });
});

describe("调序：顺序就是工坊对外的参数顺序", () => {
  const inputs: Array<ModeContractInputId> = ["prompt", "negative", "size"];

  it("上移 / 下移交换相邻两项", () => {
    expect(moveContractInput(inputs, "negative", -1)).toEqual(["negative", "prompt", "size"]);
    expect(moveContractInput(inputs, "negative", 1)).toEqual(["prompt", "size", "negative"]);
  });

  it("越界时原样返回（视图据此把首尾的按钮置灰）", () => {
    expect(moveContractInput(inputs, "prompt", -1)).toEqual(inputs);
    expect(moveContractInput(inputs, "size", 1)).toEqual(inputs);
    expect(moveContractInput(inputs, "custom-text-9", -1)).toEqual(inputs);
  });

  it("不改原数组（不可变更新）", () => {
    const before = [...inputs];
    moveContractInput(inputs, "prompt", 1);
    expect(inputs).toEqual(before);
  });

  it("拖拽移动到目标索引，保留口 id 与其余顺序", () => {
    expect(moveContractInputTo(inputs, "size", 0)).toEqual(["size", "prompt", "negative"]);
    expect(moveContractInputTo(inputs, "prompt", 2)).toEqual(["negative", "size", "prompt"]);
    expect(moveContractInputTo(inputs, "prompt", 99)).toEqual(["negative", "size", "prompt"]);
    expect(inputs).toEqual(["prompt", "negative", "size"]);
  });

  it("批量必备只改目标口，保留其余必备项", () => {
    const contract: ModeContract = { mode: "T2I", inputs, required: ["prompt"] };
    expect(setContractInputsRequired(contract, ["negative", "size"], true).required).toEqual([
      "prompt",
      "negative",
      "size",
    ]);
    expect(setContractInputsRequired(contract, ["prompt"], false).required).toEqual([]);
  });
});

describe("自定义口展示名唯一性", () => {
  it("新增 / 重命名不区分大小写，且不能与预制口重名", () => {
    const customInputs = [{ id: "custom-text-1" as const, kind: "text" as const, label: "风格" }];
    const inputs = ["prompt", "custom-text-1"];
    expect(isContractInputLabelTaken("风格", inputs, customInputs)).toBe(true);
    expect(isContractInputLabelTaken("风格", inputs, customInputs, "custom-text-1")).toBe(false);
    expect(isContractInputLabelTaken("PROMPT", inputs, customInputs)).toBe(false);
    expect(isContractInputLabelTaken("提示词", inputs, customInputs)).toBe(true);
  });

  it("已有重名数据可读，返回冲突诊断不静默删除", () => {
    const contract: ModeContract = {
      mode: "T2I",
      inputs: ["prompt", "custom-text-1", "custom-text-2"],
      customInputs: [
        { id: "custom-text-1", kind: "text", label: "风格" },
        { id: "custom-text-2", kind: "text", label: "风格" },
      ],
    };
    expect(duplicateContractInputLabels(contract)).toEqual(["风格"]);
    expect(parseModeContracts([contract])).toHaveLength(1);
  });
});

/* ── 成品配置（ISSUE #1917）──────────────────────────────────────────────
 * 内置默认从「入库的文件」回到源码之后，`ALL_CONTRACT_MODES` 是一份**手写清单**
 * —— 而手写清单的失效形态是安静的：工作流类型表新加一个生成类模式，这里没跟上，
 * 那个模式在契约编辑器里就查不到，界面上也没有任何地方会说这件事。所以用工作流
 * 类型表反向核对一遍（不是「抄一遍」：抄一遍不会红，核对会）。 */
describe("成品配置覆盖全部生成类模式", () => {
  it("ALL_CONTRACT_MODES 与工作流类型表的生成类模式逐项一致", () => {
    expect([...ALL_CONTRACT_MODES].sort()).toEqual([...GENERATIVE_MODES].sort());
  });

  it("每个模式都有一份口清单（空清单 = 该模式在工坊里没有任何对外参数）", () => {
    for (const contract of configuredModeContracts()) {
      expect(contract.inputs.length, contract.mode).toBeGreaterThan(0);
      // 模式码一律大写存（注册表按大写匹配）
      expect(contract.mode, contract.mode).toBe(contract.mode.toUpperCase());
    }
  });

  it("传入自己的模式清单时按它算（调用方不必只能吃默认全集）", () => {
    expect(configuredModeContracts(["t2i"]).map((c) => c.mode)).toEqual(["T2I"]);
  });

  it("项目默认显式覆盖按模式整份替换推导，未覆盖的模式继续跟随推导（ISSUE #3396）", () => {
    const override: ModeContract = {
      mode: "T2I",
      inputs: ["prompt", "custom-text-1"],
      required: ["prompt"],
      customInputs: [{ id: "custom-text-1", label: "画风", kind: "text" }],
    };
    const all = configuredModeContracts(undefined, [override]);
    // 被覆盖的模式 = 显式条目原样；没覆盖的仍是推导值。
    expect(all.find((c) => c.mode === "T2I")).toEqual(override);
    expect(all.find((c) => c.mode === "I2I")).toEqual(derivedModeContract("I2I"));
    // 空覆盖 = 纯推导（发货形态）。
    expect(configuredModeContracts(undefined, [])).toEqual(configuredModeContracts(undefined, []));
  });

  /* 「入库 JSON 的显式覆盖每一条都与推导有差异」（ISSUE #3396 的占位覆盖判据）
     随 #3603 退役：基线不再是「与推导的差集」，而是**完整注册表** —— 条目与
     推导逐字相同是迁移的正常形态（整份 JSON 就是从推导逐字固化的），不算
     「该删的占位」。出处唯一化的守卫由下面 `mode-contract-defaults.json：
     完整基线` 那一组承担（完整性 / 自描述 / 直读层序）。 */
});

describe("mode-contract-defaults.json：完整基线（#3603）", () => {
  it("基线覆盖全部生成类模式、无重复（parse 去重后数量不变）", () => {
    const baseline = configuredModeContracts();
    expect(baseline).toHaveLength(ALL_CONTRACT_MODES.length);
    expect(new Set(baseline.map((c) => c.mode)).size).toBe(ALL_CONTRACT_MODES.length);
  });

  it("每条必备口都显式固化（基线自描述，读取侧不留「缺省回落」这一层）", () => {
    for (const contract of configuredModeContracts()) {
      expect(Array.isArray(contract.required), contract.mode).toBe(true);
      for (const id of contract.required ?? []) {
        expect(contract.inputs.includes(id), `${contract.mode}:${id}`).toBe(true);
      }
    }
  });

  it("成品配置直读 JSON 条目（推导不会反盖基线 —— 层序反了这里当场红）", () => {
    const baseline = configuredModeContracts();
    const t2i = baseline.find((c) => c.mode === "T2I");
    /* 迁移时刻的 T2I 基线与推导一致是事实，但**判据锚的是出处**：
       configuredModeContracts 的返回必须逐字等于 JSON 里那条。 */
    expect(t2i).toEqual({
      mode: "T2I",
      inputs: ["prompt", "negative", "size", "seed"],
      required: ["prompt"],
      /* seed 口默认四态（ISSUE #6514）：基线自描述地固化「随机」（= ComfyUI randomize）。 */
      seedMode: "random",
    });
  });

  it("契约里没有「输出类别」这一格（ISSUE #4072：类别由模式码唯一决定）", () => {
    /* 回归：输出类别曾经是契约的一格（可配），于是同一个模式能被挑成与它
     * 本身矛盾类别（把文生图挑成「视频」）。现在它既不在类型里、也不在基线
     * 文件里 —— 读出来的契约只有「口清单 + 必备口 + 自定义口」。 */
    for (const contract of configuredModeContracts()) {
      expect("output" in contract, contract.mode).toBe(false);
    }
    expect("output" in derivedModeContract("T2I")).toBe(false);
  });

  it("旧数据里的「输出类别」被丢弃，不进归一化结果（ISSUE #4072）", () => {
    /* 存量文件（`data/workshop-mode-contracts.json` / 旧版基线）里那一格照读
     * 不误，但归一化后不再进契约 —— 与新写入的形状一致。 */
    const round = parseModeContracts([
      { mode: "T2I", inputs: ["prompt"], output: "video", required: ["prompt"] },
    ]);
    expect(round).toEqual([{ mode: "T2I", inputs: ["prompt"], required: ["prompt"] }]);
  });
});

describe("parseRemoteModeAdapters：固定值字段（#3590/#5765）", () => {
  it("constants 保留类型：field trim、空 field 丢行、同名字段留先到的", () => {
    const out = parseRemoteModeAdapters([
      {
        mode: "t2v",
        inputs: [{ type: "prompt", field: "prompt" }],
        constants: [
          { field: " mode ", value: "text" },
          { field: "mode", value: "keyframe" },
          { field: "", value: "x" },
          { field: "size", value: 720 },
          { field: "enabled", value: false },
          { field: "empty", value: null },
          "bad-row",
        ],
      },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]!.constants).toEqual([
      { field: "mode", value: "text" },
      { field: "size", value: 720 },
      { field: "enabled", value: false },
      { field: "empty", value: null },
    ]);
  });

  it("没有 constants / 空数组时不挂键（与「缺省 = 没有常量」一致）", () => {
    const out = parseRemoteModeAdapters([
      { mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }] },
      {
        mode: "I2V",
        inputs: [{ type: "prompt", field: "prompt" }],
        constants: [],
      },
    ]);
    expect(out).toHaveLength(2);
    expect("constants" in out[0]!).toBe(false);
    expect("constants" in out[1]!).toBe(false);
  });
});

describe("contractControlFor：契约口 → 工坊控件形态（#4494 收口）", () => {
  it("预制口逐个登记：数值口出数字框，文本口出文本，图片族口出图片选择", () => {
    expect(contractControlFor("prompt")).toBe("text");
    expect(contractControlFor("negative")).toBe("text");
    expect(contractControlFor("lora-name")).toBe("text");
    expect(contractControlFor("seed")).toBe("number");
    expect(contractControlFor("lora-strength")).toBe("number");
    expect(contractControlFor("size")).toBe("size");
    expect(contractControlFor("duration")).toBe("duration");
    expect(contractControlFor("reference-image")).toBe("image");
    expect(contractControlFor("reference-image-3")).toBe("image");
    expect(contractControlFor("first-frame")).toBe("image");
    expect(contractControlFor("last-frame")).toBe("image");
  });

  it("自定义口按作者选的简单类型；无定义 / 未知 id 兜成文本", () => {
    expect(
      contractControlFor("custom-image-1", [
        { id: "custom-image-1", kind: "image", label: "风格图" },
      ]),
    ).toBe("image");
    expect(contractControlFor("custom-image-1")).toBe("text");
    expect(contractControlFor("images")).toBe("text");
  });
});

/* ── seed 口「控件后行为」四态（ISSUE #6514，契约层）──────────────────── */
describe("模式契约的 seed 四态（seedMode）", () => {
  it("归一化：有 seed 口 + 合法四态 → 保留", () => {
    const round = parseModeContracts([
      { mode: "T2I", inputs: ["prompt", "seed"], required: ["prompt"], seedMode: "increment" },
    ]);
    expect(round[0]?.seedMode).toBe("increment");
  });

  it("归一化：非法四态丢弃（退回未配，不传矛盾配置）", () => {
    const round = parseModeContracts([
      { mode: "T2I", inputs: ["prompt", "seed"], seedMode: "bogus" },
    ]);
    expect("seedMode" in (round[0] ?? {})).toBe(false);
  });

  it("归一化：没有 seed 口时不带 seedMode（四态无处落地）", () => {
    const round = parseModeContracts([
      { mode: "T2I", inputs: ["prompt", "size"], seedMode: "random" },
    ]);
    expect("seedMode" in (round[0] ?? {})).toBe(false);
  });

  it("契约往返保留 seedMode", () => {
    const contract: ModeContract = {
      mode: "I2I",
      inputs: ["prompt", "seed"],
      required: ["prompt"],
      seedMode: "decrement",
    };
    expect(parseModeContracts(JSON.parse(JSON.stringify([contract])))).toEqual([contract]);
  });

  it("四态进「已改」判据：只有 seedMode 不同也算改过", () => {
    const base: ModeContract = { mode: "T2I", inputs: ["prompt", "seed"], seedMode: "random" };
    const tweaked: ModeContract = { mode: "T2I", inputs: ["prompt", "seed"], seedMode: "fixed" };
    expect(modeContractSignature(base)).not.toBe(modeContractSignature(tweaked));
  });

  it("contractToStatusEntries：seed 口带上契约配的四态，其余口不带", () => {
    const entries = contractToStatusEntries({
      mode: "T2I",
      inputs: ["prompt", "size", "seed"],
      seedMode: "increment",
    });
    expect(entries.find((e) => e.id === "seed")?.seedMode).toBe("increment");
    expect(entries.find((e) => e.id === "prompt")?.seedMode).toBeUndefined();
  });

  it("modeContractEntries：改过的模式按注册表带出四态；未改的回落内置默认", () => {
    const stored = parseModeContracts([
      { mode: "T2I", inputs: ["prompt", "seed"], seedMode: "fixed" },
    ]);
    expect(modeContractEntries("t2i", stored).find((e) => e.id === "seed")?.seedMode).toBe("fixed");
    /* 未改过（回落 exposedParamsForMode）时条目不带 seedMode —— 那一份没有契约来源。 */
    expect(
      modeContractEntries("t2i", [])
        .filter((e) => e.id === "seed")
        .every((e) => e.seedMode === undefined),
    ).toBe(true);
  });
});

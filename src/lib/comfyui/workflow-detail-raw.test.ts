import { describe, expect, it } from "vitest";

import {
  buildRawInputs,
  buildInnerNodeInputs,
  collectGraphImageInputs,
} from "~/lib/comfyui/workflow-detail-raw";
import { asRawWorkflow, mapSeedModesByOrder, type RawWorkflow } from "~/lib/comfyui/raw";

const WRAPPER = "aaaaaaaa-1111-2222-3333-444444444444";

/** 把 fixture 过一遍与生产同源的收窄，失败即让用例显式失败。 */
function requireRawWorkflow(v: unknown): RawWorkflow {
  const raw = asRawWorkflow(v);
  if (raw === null) {
    throw new Error("fixture 不是合法的 RawWorkflow");
  }
  return raw;
}

/** ComfyUI 导出的子工作流封装节点：wrapper 本层槽位名是自动编号的别名
 *  （`value_1`），业务语义在内部节点上，靠 `properties.proxyWidgets`
 *  （[内部节点 id, 内部字段名]）关联。 */
const wrapperWorkflow = requireRawWorkflow({
  last_node_id: 12,
  nodes: [
    {
      id: 1,
      type: WRAPPER,
      pos: [0, 0],
      size: [300, 200],
      properties: {
        proxyWidgets: [
          ["12", "seed"],
          ["12", "steps"],
        ],
      },
      widgets_values: [],
      inputs: [
        {
          name: "value_1",
          type: "INT",
          link: null,
          widget: { name: "value_1" },
          idx: 0,
        },
        {
          name: "value_2",
          type: "INT",
          link: null,
          widget: { name: "value_2" },
          idx: 1,
        },
      ],
      outputs: [{ name: "LATENT", type: "LATENT", links: [] }],
    },
  ],
  links: [],
  definitions: {
    subgraphs: [
      {
        id: WRAPPER,
        name: "Sampler",
        nodes: [
          {
            id: 12,
            type: "KSampler",
            inputs: [
              { name: "model", type: "MODEL" },
              {
                name: "seed",
                type: "INT",
                widget: { name: "seed" },
                label: "随机种子",
              },
              {
                name: "steps",
                type: "INT",
                widget: { name: "steps" },
                localized_name: "步数",
              },
            ],
            widgets_values: [12_345, "fixed", 20],
            outputs: [{ name: "LATENT", type: "LATENT", links: [] }],
          },
        ],
        links: [],
        inputs: [
          {
            id: "pin-a",
            name: "value_1",
            type: "INT",
            pos: [0, 0],
            linkIds: [],
          },
          {
            id: "pin-b",
            name: "value_2",
            type: "INT",
            pos: [0, 50],
            linkIds: [],
          },
        ],
        outputs: [],
      },
    ],
  },
});

async function noCombo(): Promise<undefined> {
  return Promise.resolve(undefined);
}

/** 没有 object_info 声明时的多行查询桩：判定只剩「值很长」那条数据判据。 */
async function noMultiline(): Promise<undefined> {
  return Promise.resolve(undefined);
}

describe("buildRawInputs — 子工作流封装节点的 proxyField 暂存", () => {
  it("按 proxyWidgets 记下内部真实字段（label / localized 一并带上）", async () => {
    const { rawInputsById } = await buildRawInputs(wrapperWorkflow, noCombo, noMultiline);
    const entries = rawInputsById["1"]!;
    expect(entries).toHaveLength(2);
    expect(entries[0]!.name).toBe("value_1");
    expect(entries[0]!.proxyField).toEqual({
      nodeId: "12",
      field: "seed",
      label: "随机种子",
    });
    expect(entries[1]!.name).toBe("value_2");
    expect(entries[1]!.proxyField).toEqual({
      nodeId: "12",
      field: "steps",
      localized: "步数",
    });
    /* 暴露口的值仍是内部节点的真实控件值（proxyWidgets 配对没被破坏），
     *  seed 的行为默认值也随内部节点带过来。 */
    expect(entries[0]!.widgetValue).toBe(12_345);
    expect(entries[0]!.seedMode).toBe("fixed");
    expect(entries[1]!.widgetValue).toBe(20);
  });

  it("普通（非封装）节点不带 proxyField", async () => {
    const plain = requireRawWorkflow({
      last_node_id: 1,
      nodes: [
        {
          id: 7,
          type: "KSampler",
          pos: [0, 0],
          inputs: [{ name: "seed", type: "INT", link: null, widget: { name: "seed" } }],
          widgets_values: [42],
        },
      ],
      links: [],
    });
    const { rawInputsById } = await buildRawInputs(plain, noCombo, noMultiline);
    expect(rawInputsById["7"]![0]!.proxyField).toBeUndefined();
  });

  it("proxyWidgets 指向的内部节点缺失时仍记下字段名（比别名有信息量）", async () => {
    const snapshot: unknown = JSON.parse(JSON.stringify(wrapperWorkflow));
    const broken = requireRawWorkflow(snapshot);
    const subs = broken.definitions!.subgraphs!;
    const key = Object.keys(subs)[0]!;
    subs[key]!.nodes = [];
    const { rawInputsById } = await buildRawInputs(broken, noCombo, noMultiline);
    expect(rawInputsById["1"]![0]!.proxyField).toEqual({
      nodeId: "12",
      field: "seed",
    });
  });
});

describe("buildRawInputs — seed 后无哨兵槽的 legacy 配对（ISSUE #4931）", () => {
  /** 只暴露 seed、不暴露其随机化控制的封装节点（type 是子图 UUID，控件顺序表
   *  查不到 ⇒ 走 legacy 游标）：`widgets_values` 里没有 `control_after_generate`
   *  哨兵槽，seed 后的槽属于下一个真控件（模型 COMBO）。游标必须按长度判定
   *  「无哨兵」，否则从 unet_name 起整体错位一位。 */
  const seedlessSentinel = requireRawWorkflow({
    last_node_id: 1,
    nodes: [
      {
        id: 105,
        type: "4c314f31-ecda-4b08-ae98-faaba1bf613f",
        pos: [-596, 4933],
        inputs: [
          { name: "prompt", type: "STRING", link: null, widget: { name: "prompt" } },
          { name: "noise_seed", type: "INT", link: null, widget: { name: "noise_seed" } },
          { name: "unet_name", type: "COMBO", link: null, widget: { name: "unet_name" } },
          { name: "clip_name", type: "COMBO", link: null, widget: { name: "clip_name" } },
          { name: "vae_name", type: "COMBO", link: null, widget: { name: "vae_name" } },
        ],
        widgets_values: [
          "a prompt",
          757_358_688_076_805,
          "unet.safetensors",
          "clip.safetensors",
          "vae.safetensors",
        ],
        outputs: [{ name: "VIDEO", type: "VIDEO", links: [] }],
      },
    ],
    links: [],
  });

  function valueByName(entries: Array<{ name: string; widgetValue?: unknown }>) {
    return Object.fromEntries(entries.map((e) => [e.name, e.widgetValue]));
  }

  it("widgets_values 无哨兵槽时按无哨兵顺序配对（unet_name 不错位）", async () => {
    const { rawInputsById } = await buildRawInputs(seedlessSentinel, noCombo, noMultiline);
    const byName = valueByName(rawInputsById["105"]!);
    expect(byName["prompt"]).toBe("a prompt");
    expect(byName["noise_seed"]).toBe(757_358_688_076_805);
    expect(byName["unet_name"]).toBe("unet.safetensors");
    expect(byName["clip_name"]).toBe("clip.safetensors");
    expect(byName["vae_name"]).toBe("vae.safetensors");
    expect(rawInputsById["105"]!.find((e) => e.name === "noise_seed")!.seedMode).toBeUndefined();
  });

  it("widgets_values 带哨兵槽时仍按含哨兵顺序配对（回归对照）", async () => {
    const snapshot: unknown = JSON.parse(JSON.stringify(seedlessSentinel));
    const withSentinel = requireRawWorkflow(snapshot);
    withSentinel.nodes[0]!.widgets_values = [
      "a prompt",
      757_358_688_076_805,
      "fixed",
      "unet.safetensors",
      "clip.safetensors",
      "vae.safetensors",
    ];
    const { rawInputsById } = await buildRawInputs(withSentinel, noCombo, noMultiline);
    const byName = valueByName(rawInputsById["105"]!);
    expect(byName["noise_seed"]).toBe(757_358_688_076_805);
    expect(byName["unet_name"]).toBe("unet.safetensors");
    expect(byName["clip_name"]).toBe("clip.safetensors");
    expect(byName["vae_name"]).toBe("vae.safetensors");
    expect(rawInputsById["105"]!.find((e) => e.name === "noise_seed")!.seedMode).toBe("fixed");
  });
});

describe("mapSeedModesByOrder — seed 后哨兵值折算成前端四态", () => {
  const ORDER = ["seed", "__control_after_generate__", "steps"];

  it("含哨兵槽时按紧随其后的值折算（randomize → random，fixed 逐字保留）", () => {
    expect(mapSeedModesByOrder(ORDER, [1234, "fixed", 20]).get("seed")).toBe("fixed");
    expect(mapSeedModesByOrder(ORDER, [1234, "randomize", 20]).get("seed")).toBe("random");
    expect(mapSeedModesByOrder(ORDER, [1234, "increment", 20]).get("seed")).toBe("increment");
    expect(mapSeedModesByOrder(ORDER, [1234, "decrement", 20]).get("seed")).toBe("decrement");
  });

  it("无哨兵槽的值序列或非法值不臆造默认行为", () => {
    expect(mapSeedModesByOrder(ORDER, [1234, 20]).size).toBe(0);
    expect(mapSeedModesByOrder(ORDER, [1234, "bogus", 20]).size).toBe(0);
    expect(mapSeedModesByOrder(undefined, [1234, "fixed", 20]).size).toBe(0);
  });
});

describe("buildRawInputs — 封装槽位的作者名从子图边界 pin 回收（ISSUE #349）", () => {
  /** 真实导出形状：wrapper 本层只有自动编号的别名，`properties.proxyWidgets`
   *  被 ComfyUI 隔离掉（只剩 quarantine），作者名只留在子图边界 `inputs[]` 上。 */
  const quarantined = requireRawWorkflow({
    last_node_id: 4,
    nodes: [
      {
        id: 4,
        type: WRAPPER,
        pos: [0, 0],
        inputs: [
          {
            name: "value_1",
            type: "INT",
            link: null,
            widget: { name: "value_1" },
          },
          {
            name: "value_2",
            type: "INT",
            link: null,
            widget: { name: "value_2" },
          },
        ],
        outputs: [],
        properties: { proxyWidgetErrorQuarantine: [["12", "seed"]] },
        widgets_values: [],
      },
    ],
    links: [],
    definitions: {
      subgraphs: [
        {
          id: WRAPPER,
          name: "I2V",
          inputs: [
            { name: "value_1", label: "Seed", type: "INT" },
            { name: "value_2", type: "INT" },
          ],
          nodes: [],
        },
      ],
    },
  });

  it("本层没写 label 时用边界 pin 的作者名", async () => {
    const { rawInputsById } = await buildRawInputs(quarantined, noCombo, noMultiline);
    expect(rawInputsById["4"]![0]!.label).toBe("Seed");
  });

  it("边界 pin 也没写 label 时保持原样（不给无信息量的名字）", async () => {
    const { rawInputsById } = await buildRawInputs(quarantined, noCombo, noMultiline);
    expect(rawInputsById["4"]![1]!.label).toBeUndefined();
  });

  it("作者真在本层写了别的名字时以本层为准，边界 pin 不覆盖", async () => {
    const snapshot: unknown = JSON.parse(JSON.stringify(quarantined));
    const own = requireRawWorkflow(snapshot);
    own.nodes[0]!.inputs![0]!.label = "我的种子";
    const { rawInputsById } = await buildRawInputs(own, noCombo, noMultiline);
    expect(rawInputsById["4"]![0]!.label).toBe("我的种子");
  });

  it("普通节点的 pin 名不会被同名的子图边界 pin 覆盖", async () => {
    const plain = requireRawWorkflow({
      last_node_id: 7,
      nodes: [
        {
          id: 7,
          type: "PrimitiveInt",
          inputs: [
            {
              name: "value_1",
              type: "INT",
              link: null,
              widget: { name: "value_1" },
            },
          ],
          widgets_values: [1],
        },
      ],
      links: [],
      definitions: quarantined.definitions,
    });
    const { rawInputsById } = await buildRawInputs(plain, noCombo, noMultiline);
    expect(rawInputsById["7"]![0]!.label).toBeUndefined();
  });
});

describe("buildInnerNodeInputs — 子图内部节点输入索引", () => {
  it("按内部节点 id 索引出 name / label / localized / type 与控件值", () => {
    const inner = buildInnerNodeInputs(wrapperWorkflow);
    const seed = inner["12"]!.find((input) => input.name === "seed");
    expect(seed).toBeDefined();
    expect(seed!.label).toBe("随机种子");
    expect(seed!.type).toBe("INT");
    /* widgets_values[0] 属于 seed；seed 家族多占一个
     *  control_after_generate 槽，故 steps 取到下标 2。 */
    expect(seed!.widgetValue).toBe(12_345);
    expect(seed!.seedMode).toBe("fixed");
    expect(inner["12"]!.find((input) => input.name === "steps")!.widgetValue).toBe(20);
  });

  it("没有子图定义时返回空表", () => {
    expect(buildInnerNodeInputs({ nodes: [] })).toEqual({});
    expect(buildInnerNodeInputs(null)).toEqual({});
  });

  it("纯连线端口不入控件槽计数", () => {
    const inner = buildInnerNodeInputs(wrapperWorkflow);
    const model = inner["12"]!.find((input) => input.name === "model");
    expect(model).toBeDefined();
    expect(model!.isConnection).toBe(false);
    expect(model!.widget).toBeUndefined();
    expect(model!.widgetValue).toBeUndefined();
  });
});

describe("buildRawInputs — proxyWidgets 的键形态与配对（ISSUE #349）", () => {
  /** 把 wrapper 的 proxyWidgets 换成任意形态，其余保持真实导出形状。 */
  function withProxy(props: Record<string, unknown>): RawWorkflow {
    const clone = requireRawWorkflow(structuredClone(wrapperWorkflow));
    clone.nodes[0]!.properties = props;
    return clone;
  }

  it("对象形态 proxyWidgets（键即槽位名）也能解析出内部字段", async () => {
    const { rawInputsById } = await buildRawInputs(
      withProxy({
        proxyWidgets: { value_1: ["12", "seed"], value_2: ["12", "steps"] },
      }),
      noCombo,
      noMultiline,
    );
    const entries = rawInputsById["1"]!;
    expect(entries[0]!.proxyField?.field).toBe("seed");
    expect(entries[1]!.proxyField?.field).toBe("steps");
  });

  it("槽位名偏离位置序时按名字匹配，不按位置硬塞", async () => {
    /* 私有导出里槽位名不叫 value_N：位置序会把 seed 安到 value_9 上；按名匹配
     *  才能把 value_1 对回它自己的目标（ISSUE #349：value_1 一直是 PrimitiveInt
     *  的 `value`，不是 KSampler 的 seed）。 */
    const { rawInputsById } = await buildRawInputs(
      withProxy({
        proxyWidgets: { value_2: ["12", "steps"], value_1: ["12", "seed"] },
      }),
      noCombo,
      noMultiline,
    );
    const entries = rawInputsById["1"]!;
    expect(entries[0]!.name).toBe("value_1");
    expect(entries[0]!.proxyField?.field).toBe("seed");
    expect(entries[1]!.name).toBe("value_2");
    expect(entries[1]!.proxyField?.field).toBe("steps");
  });

  it("位置序目标撞车时宁可留空，也不把别的槽位的字段名安上", async () => {
    /* 只有一条映射却有两个 widget 槽位：位置 0 命中，位置 1 必须留空 ——
     *  否则第二个槽位会顶着第一个槽位的字段名，显示名彻底错位。 */
    const { rawInputsById } = await buildRawInputs(
      withProxy({ proxyWidgets: [["12", "seed"]] }),
      noCombo,
      noMultiline,
    );
    const entries = rawInputsById["1"]!;
    expect(entries[0]!.proxyField?.field).toBe("seed");
    expect(entries[1]!.proxyField).toBeUndefined();
  });

  it("畸形条目（长度不足 / 键对不上任何槽位）被安全忽略", async () => {
    const { rawInputsById } = await buildRawInputs(
      withProxy({
        proxyWidgets: [["12"], ["12", "steps"], ["12", "seed"]].slice(0, 2),
      }),
      noCombo,
      noMultiline,
    );
    const entries = rawInputsById["1"]!;
    expect(entries[0]!.proxyField?.field).toBe("steps");
    expect(entries[1]!.proxyField).toBeUndefined();
  });

  it("没有 proxyWidgets（被隔离）时行为与旧版一致：只留别名，不猜字段", async () => {
    const { rawInputsById } = await buildRawInputs(
      withProxy({ proxyWidgetErrorQuarantine: [["12", "seed"]] }),
      noCombo,
      noMultiline,
    );
    const entries = rawInputsById["1"]!;
    expect(entries[0]!.proxyField).toBeUndefined();
    expect(entries[0]!.name).toBe("value_1");
  });
});

describe("collectGraphImageInputs — 参考图扇出候选（#4405）", () => {
  /** MiniMax 现场形状：图片族消费口是**没勾选暴露**的张量连线口，
   *  LoadImage 的 upload 是部件口（不该进候选）。 */
  const inputsById = {
    "69": [
      { name: "clip", type: "CLIP", isConnection: true },
      { name: "images.image_0", type: "IMAGE", isConnection: true },
      { name: "images.image_1", type: "IMAGE", isConnection: false },
      { name: "mask", type: "MASK", isConnection: false },
      { name: "width", type: "INT", isConnection: false, widget: { name: "width" } },
    ],
    "45": [
      { name: "image", type: "COMBO", isConnection: false, widget: { name: "image" } },
      { name: "upload", type: "IMAGEUPLOAD", isConnection: false, widget: { name: "upload" } },
    ],
    "34": [
      { name: "images.image1", type: "IMAGE", isConnection: true },
      { name: "images.image2", type: "image", isConnection: false },
      { name: "audios.audio1", type: "AUDIO", isConnection: false },
    ],
  };

  it("收全图 IMAGE/MASK 连线口（含未连线），部件口与其它类型不进候选", () => {
    const ports = collectGraphImageInputs(inputsById);
    expect(ports.map((port) => port.ioKey)).toEqual([
      "34::param::images.image1",
      "34::param::images.image2",
      "69::param::images.image_0",
      "69::param::images.image_1",
      "69::param::mask",
    ]);
    expect(ports[0]).toEqual({
      ioKey: "34::param::images.image1",
      label: "images.image1（34）",
      name: "images.image1",
      nodeId: "34",
    });
  });

  it("子图哨兵口（isBoundary）不进候选", () => {
    const ports = collectGraphImageInputs({
      "9": [{ name: "images", type: "IMAGE", isConnection: true, isBoundary: true }],
    });
    expect(ports).toEqual([]);
  });

  it("空图 / 无图片口时返回空数组", () => {
    expect(collectGraphImageInputs({})).toEqual([]);
    expect(
      collectGraphImageInputs({ "1": [{ name: "seed", type: "INT", isConnection: false }] }),
    ).toEqual([]);
  });
});

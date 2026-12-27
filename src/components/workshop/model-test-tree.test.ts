// 树形菜单纯构建的行为测试：三种布局的分组、多模式候选的叶子展开与同值去重。
import { describe, expect, it } from "vitest";

import type { WorkshopWorkflowOption } from "~/lib/workshop/generation-client";

import {
  buildModelTree,
  buildPinnedModelGroups,
  buildPinnedTree,
  filterModelTreeEntries,
  modelNameListFromStorage,
  modelTreeCountOf,
  modelTreeEntriesForKind,
  pushRecentModel,
  toggleModelName,
  type ModelTreeEntry,
} from "./model-test-tree";
import type { AdaptersByModel, ModelTestKind, TestCandidate } from "./model-test-config";

/** 远端候选（设置页条目形状：baseUrl 非空才进候选池）。 */
function remote(name: string, kind: ModelTestKind): TestCandidate {
  return { baseUrl: "https://api.example.com/v1", kind, local: false, name };
}

/** 工作流候选（工作流库条目形状，modes 声明决定可测模式）。 */
function workflowCand(
  id: string,
  name: string,
  kind: "image" | "video",
  modes: Array<string>,
  source: WorkshopWorkflowOption["source"],
): TestCandidate {
  const workflow: WorkshopWorkflowOption = {
    category: kind,
    encapsulationReady: true,
    id,
    modelTags: [name],
    modes,
    name: `工作流 ${id}`,
    source,
    ...(modes[0] === undefined ? {} : { taskType: modes[0] }),
  };
  return { baseUrl: null, kind, local: true, name, workflow };
}

describe("modelTreeEntriesForKind", () => {
  it("工作流候选按 modes 声明展开成多片叶子", () => {
    const entries = modelTreeEntriesForKind({
      adaptersByModel: undefined,
      candidates: [workflowCand("wf1", "z-image", "image", ["T2I", "I2I"], "disk")],
      kind: "image",
    });
    expect(entries.map((entry) => [entry.value, entry.mode])).toEqual([
      ["wf::wf1", "T2I"],
      ["wf::wf1", "I2I"],
    ]);
    expect(entries[0]).toMatchObject({ label: "z-image", modelName: "z-image", source: "disk" });
  });

  it("远端候选按已配适配器展开，注册表之外的模式码不进树", () => {
    const adaptersByModel: AdaptersByModel = {
      agnes: [{ mode: "T2I" }, { mode: "I2I" }, { mode: "NOT_A_MODE" }],
    };
    const entries = modelTreeEntriesForKind({
      adaptersByModel,
      candidates: [remote("agnes", "image")],
      kind: "image",
    });
    expect(entries.map((entry) => entry.mode)).toEqual(["T2I", "I2I"]);
    expect(entries.every((entry) => entry.source === "remote")).toBe(true);
  });

  it("对话候选没有模式维度：一条候选一片叶子（mode 为空串）", () => {
    const entries = modelTreeEntriesForKind({
      adaptersByModel: undefined,
      candidates: [remote("minimax_h3", "chat")],
      kind: "chat",
    });
    expect(entries).toEqual([
      {
        kind: "chat",
        label: "minimax_h3",
        local: false,
        mode: "",
        modelName: "minimax_h3",
        source: "remote",
        value: "minimax_h3",
      },
    ]);
  });
});

describe("buildModelTree", () => {
  const entries: Array<ModelTreeEntry> = [
    {
      kind: "image",
      label: "z-image",
      local: true,
      mode: "T2I",
      modelName: "z-image",
      source: "disk",
      value: "wf::wf1",
    },
    {
      kind: "image",
      label: "z-image",
      local: true,
      mode: "I2I",
      modelName: "z-image",
      source: "official",
      value: "wf::wf2",
    },
    {
      kind: "image",
      label: "z-image",
      local: true,
      mode: "T2I",
      modelName: "z-image",
      source: "cloud",
      value: "wf::wf3",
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

  it("按用途：图片 → 模式 → 模型 → 来源叶，点来源直接打开工作流（#5896）", () => {
    const tree = buildModelTree("kind", entries);
    expect(tree.map((node) => node.label)).toEqual(["图片", "视频", "对话"]);
    const image = tree[0];
    expect(image?.children.map((node) => node.label)).toEqual(["文生图", "图像编辑"]);
    const t2i = image?.children[0];
    expect(t2i?.children.map((node) => node.label)).toEqual(["z-image", "agnes-image"]);
    const zImage = t2i?.children[0];
    /* 单一来源：来源自己变成一片可点叶（标签 = 来源名），四级直达叶子，
     * 没有原来「官方 › 同名模型」的第五级。 */
    expect(zImage?.children.map((node) => node.label)).toEqual(["磁盘", "云端"]);
    expect(zImage?.children.map((node) => node.entry?.value)).toEqual(["wf::wf1", "wf::wf3"]);
    expect(zImage?.children[0]?.children).toHaveLength(0);
    /* #6503：来源折成叶时标签即来源名 → 行内不再重复挂来源徽标（渲染层据此抑制）。 */
    expect(zImage?.children.every((node) => node.labelIsSource === true)).toBe(true);
    const agnes = t2i?.children[1];
    /* 单一来源（远端）+ 单一取值：不再挂「远端」子行，模型行自己就是可点叶，
       来源徽标由渲染层挂在行右（本轮收敛）。 */
    expect(agnes?.entry?.value).toBe("agnes");
    expect(agnes?.children).toHaveLength(0);
    expect(agnes?.source).toBe("remote");
  });

  it("按用途：同模型同模式的单一来源多工作流，保留分组但来源徽标提到组头", () => {
    const tree = buildModelTree("kind", [
      {
        kind: "image",
        label: "alpha",
        local: true,
        mode: "T2I",
        modelName: "m1",
        source: "disk",
        value: "wf::a",
      },
      {
        kind: "image",
        label: "beta",
        local: true,
        mode: "T2I",
        modelName: "m1",
        source: "disk",
        value: "wf::b",
      },
    ]);
    const model = tree[0]?.children[0]?.children[0];
    expect(model?.label).toBe("m1");
    expect(model?.source).toBe("disk");
    expect(model?.children.map((node) => node.label)).toEqual(["alpha", "beta"]);
    expect(model?.children.every((node) => node.entry !== undefined)).toBe(true);
  });

  it("按用途：对话 → 供应商 → 模型叶，不再有「远端 / 本地」层（#5896）", () => {
    const tree = buildModelTree("kind", entries);
    const chat = tree[2];
    /* 没有 supplier 的候选回落到来源名分组；有 supplier 时按供应商分组（下方用例）。 */
    expect(chat?.children.map((node) => node.label)).toEqual(["本地"]);
    const localGroup = chat?.children[0];
    expect(localGroup?.children.map((node) => node.label)).toEqual(["minimax_h3"]);
    expect(localGroup?.children[0]?.entry?.value).toBe("minimax_h3");
  });

  it("按用途：对话模型按供应商分组，二级目录就是供应商名（#5896）", () => {
    const chatEntries = modelTreeEntriesForKind({
      adaptersByModel: undefined,
      candidates: [
        {
          name: "agnes-2.5-flash",
          kind: "chat",
          baseUrl: "https://a/v1",
          local: false,
          supplier: "Agnes",
        },
        {
          name: "agnes-2.5-pro",
          kind: "chat",
          baseUrl: "https://a/v1",
          local: false,
          supplier: "Agnes",
        },
        { name: "gpt-4o", kind: "chat", baseUrl: "https://b/v1", local: false, supplier: "OpenAI" },
      ],
      kind: "chat",
    });
    const chat = buildModelTree("kind", chatEntries).find((node) => node.label === "对话");
    expect(chat?.children.map((node) => node.label)).toEqual(["Agnes", "OpenAI"]);
    const agnesGroup = chat?.children[0];
    expect(agnesGroup?.children.map((node) => node.label)).toEqual([
      "agnes-2.5-flash",
      "agnes-2.5-pro",
    ]);
    expect(chat?.children[1]?.children[0]?.entry?.value).toBe("gpt-4o");
  });

  it("按来源：磁盘 / 官方 / 云端 / 远端 / 本地各自按用途与模式展开，模型收成直达叶（#6503）", () => {
    const tree = buildModelTree("source", entries);
    expect(tree.map((node) => node.label)).toEqual(["磁盘", "官方", "云端", "远端", "本地"]);
    const disk = tree[0];
    expect(disk?.key).toBe("source:disk");
    expect(disk?.children.map((node) => node.label)).toEqual(["图片"]);
    /* 来源已是顶层骨架 → 模型层不再重复来源分组 / 同名叶子：磁盘 › 图片 › 文生图 › z-image(叶)。 */
    const diskModel = disk?.children[0]?.children[0]?.children[0];
    expect(diskModel?.label).toBe("z-image");
    expect(diskModel?.entry?.value).toBe("wf::wf1");
    expect(diskModel?.children).toHaveLength(0);
    const official = tree[1];
    expect(official?.children[0]?.children[0]?.label).toBe("图像编辑");
    expect(official?.children[0]?.children[0]?.children[0]?.entry?.value).toBe("wf::wf2");
    const remoteGroup = tree[3];
    expect(remoteGroup?.children.map((node) => node.label)).toEqual(["图片", "视频"]);
    expect(remoteGroup?.children[0]?.children[0]?.children[0]?.entry?.value).toBe("agnes");
  });

  it("按来源：没有候选的来源组不出现", () => {
    const tree = buildModelTree(
      "source",
      entries.filter((entry) => entry.source === "remote"),
    );
    expect(tree.map((node) => node.label)).toEqual(["远端"]);
  });

  it("按模型：模型 → 模式 → 来源，同模型同模式的多来源都保留", () => {
    const withRemoteClash: Array<ModelTreeEntry> = [
      ...entries,
      {
        kind: "image",
        label: "z-image",
        local: false,
        mode: "T2I",
        modelName: "z-image",
        source: "remote",
        value: "z-image-remote",
      },
    ];
    const tree = buildModelTree("model", withRemoteClash);
    const zImageGroups = tree.filter((node) => node.label === "z-image");
    expect(zImageGroups).toHaveLength(1);
    const zImage = zImageGroups[0];
    expect(zImage?.children.map((node) => node.label)).toEqual(["文生图", "图像编辑"]);
    const t2i = zImage?.children[0];
    expect(t2i?.children.map((node) => node.label)).toEqual(["磁盘", "云端", "远端"]);
    /* #6503：来源收成直达叶（标签 = 来源名，labelIsSource），不再在其下挂模型名叶子。 */
    expect(t2i?.children.map((node) => node.entry?.value)).toEqual([
      "wf::wf1",
      "wf::wf3",
      "z-image-remote",
    ]);
    expect(t2i?.children.every((node) => node.children.length === 0 && node.labelIsSource)).toBe(
      true,
    );
  });

  it("按模型：同来源同模式同取值只出现一次", () => {
    const tree = buildModelTree("model", [...entries, entries[0]!]);
    const zImage = tree.find((node) => node.label === "z-image");
    const diskLeaves = zImage?.children[0]?.children.filter((node) => node.label === "磁盘");
    /* 收成一片直达叶（不重复、无子层）。 */
    expect(diskLeaves).toHaveLength(1);
    expect(diskLeaves?.[0]?.entry?.value).toBe("wf::wf1");
    expect(diskLeaves?.[0]?.children).toHaveLength(0);
  });
});

describe("搜索 / 收藏 / 最近使用（#5717）", () => {
  const entries: Array<ModelTreeEntry> = [
    ...modelTreeEntriesForKind({
      adaptersByModel: undefined,
      candidates: [workflowCand("wf-1", "z-image", "image", ["T2I"], "disk")],
      kind: "image",
    }),
    ...modelTreeEntriesForKind({
      adaptersByModel: { agnes: [{ mode: "T2I" }] },
      candidates: [remote("agnes", "image")],
      kind: "image",
    }),
  ];

  it("即时搜索按模型名 / 来源 / 用途命中，空查询返回全部", () => {
    expect(filterModelTreeEntries(entries, "").length).toBe(entries.length);
    expect(filterModelTreeEntries(entries, "z-im").map((entry) => entry.modelName)).toEqual([
      "z-image",
    ]);
    expect(filterModelTreeEntries(entries, "远端").map((entry) => entry.modelName)).toEqual([
      "agnes",
    ]);
    expect(filterModelTreeEntries(entries, "图片").map((entry) => entry.modelName)).toEqual([
      "z-image",
      "agnes",
    ]);
    expect(filterModelTreeEntries(entries, "不存在")).toEqual([]);
  });

  it("收藏是开关；最近使用去重、移到最前并只留最近 6 个", () => {
    expect(toggleModelName([], "a")).toEqual(["a"]);
    expect(toggleModelName(["a", "b"], "a")).toEqual(["b"]);

    expect(pushRecentModel(["b", "a"], "a")).toEqual(["a", "b"]);
    expect(pushRecentModel([], "a")).toEqual(["a"]);
    expect(pushRecentModel(["a", "b", "c", "d", "e", "f", "g"], "h")).toEqual([
      "h",
      "a",
      "b",
      "c",
      "d",
      "e",
    ]);
  });

  it("置顶两块互斥：收藏优先、最近使用去重；「模型」页签吃完整条目（#6361 / #6440）", () => {
    const groups = buildPinnedModelGroups({
      entries,
      favorites: ["agnes"],
      recent: ["agnes", "z-image", "agnes"],
    });
    expect(groups.favorites.entries.map((entry) => entry.modelName)).toEqual(["agnes"]);
    /* 收藏过的不再重复进最近使用。 */
    expect(groups.recent.entries.map((entry) => entry.modelName)).toEqual(["z-image"]);
    /* 不再产出「其余」那块：模型页签列全部条目。摘除是按条目算的，没算「摘完
     * 这个用途还剩什么」—— 一个用途全部条目都在最近使用时整组会静默消失。 */
    expect("rest" in groups).toBe(false);
    expect(groups.favorites.key).toBe("pin:favorites");
    expect(groups.recent.label).toBe("最近使用");
  });

  it("置顶页签的树跟着当前布局走，空组不造空壳（#6361）", () => {
    const groups = buildPinnedModelGroups({
      entries,
      favorites: [],
      recent: ["z-image"],
    });
    const kindTree = buildPinnedTree("kind", groups.recent);
    expect(kindTree).toHaveLength(1);
    expect(kindTree[0]?.key).toBe("pin:recent");
    expect(kindTree[0]?.children.map((node) => node.label)).toEqual(["图片"]);

    /* 换成按来源布局时同一份条目按来源摆，不会切页签就变回按用途。 */
    const sourceTree = buildPinnedTree("source", groups.recent);
    expect(sourceTree[0]?.children.map((node) => node.label)).toEqual(["磁盘"]);

    /* 空组 → 空树（由调用方给空态文案）。 */
    expect(buildPinnedTree("kind", groups.favorites)).toEqual([]);
  });

  it("本地存储清单：坏 JSON / 非字符串项安全丢弃", () => {
    expect(modelNameListFromStorage(null)).toEqual([]);
    expect(modelNameListFromStorage("not json")).toEqual([]);
    expect(modelNameListFromStorage('{"a":1}')).toEqual([]);
    expect(modelNameListFromStorage('["a", 1, "", "b"]')).toEqual(["a", "b"]);
  });
});

describe("modelTreeCountOf：模型数 ⇄ 来源变体数（#5712）", () => {
  /* 同一模型挂三个来源（磁盘 / 官方 / 云端）各一条工作流；另一个远端模型
   * 只在 T2I。模型组应数 2 个模型，来源组各数 1 条工作流。 */
  const entries: Array<ModelTreeEntry> = [
    ...modelTreeEntriesForKind({
      adaptersByModel: undefined,
      candidates: [
        workflowCand("wf-disk", "z-image", "image", ["T2I"], "disk"),
        workflowCand("wf-official", "z-image", "image", ["T2I"], "official"),
        workflowCand("wf-cloud", "z-image", "image", ["T2I"], "cloud"),
      ],
      kind: "image",
    }),
    ...modelTreeEntriesForKind({
      adaptersByModel: { agnes: [{ mode: "T2I" }] },
      candidates: [remote("agnes", "image")],
      kind: "image",
    }),
  ];

  const find = (nodes: ReturnType<typeof buildModelTree>, label: string) =>
    nodes.find((node) => node.label === label);

  it("按用途：用途 / 模式 / 模型组数不同模型名，来源组数工作流", () => {
    const tree = buildModelTree("kind", entries);
    const image = find(tree, "图片")!;
    expect(modelTreeCountOf(image)).toEqual({ count: 2, unit: "模型" });

    const t2i = find(image.children, "文生图")!;
    expect(modelTreeCountOf(t2i)).toEqual({ count: 2, unit: "模型" });

    const zImage = find(t2i.children, "z-image")!;
    /* 三来源副本是同一个模型：模型组显示 1，不再虚增成 3。 */
    expect(modelTreeCountOf(zImage)).toEqual({ count: 1, unit: "模型" });

    /* 来源组仍给出自己的变体读数：每个来源下各一条工作流。 */
    for (const source of zImage.children) {
      expect(modelTreeCountOf(source)).toEqual({ count: 1, unit: "工作流" });
    }
  });

  it("按来源：顶层来源目录数来源变体，其下用途组数模型", () => {
    const tree = buildModelTree("source", entries);
    const remoteNode = find(tree, "远端")!;
    /* 远端来源里是 API 模型（不是工作流）：这里只有一个远端候选 agnes。 */
    expect(modelTreeCountOf(remoteNode)).toEqual({ count: 1, unit: "模型" });

    const diskNode = find(tree, "磁盘")!;
    expect(modelTreeCountOf(diskNode)).toEqual({ count: 1, unit: "工作流" });
    const imageUnderDisk = find(diskNode.children, "图片")!;
    expect(modelTreeCountOf(imageUnderDisk)).toEqual({ count: 1, unit: "模型" });
  });

  it("按模型：模型组与模式组数模型，来源子组数工作流", () => {
    const tree = buildModelTree("model", entries);
    const zImage = find(tree, "z-image")!;
    expect(modelTreeCountOf(zImage)).toEqual({ count: 1, unit: "模型" });
    const t2i = find(zImage.children, "文生图")!;
    expect(modelTreeCountOf(t2i)).toEqual({ count: 1, unit: "模型" });
    for (const source of t2i.children) {
      expect(modelTreeCountOf(source)).toEqual({ count: 1, unit: "工作流" });
    }
  });
});

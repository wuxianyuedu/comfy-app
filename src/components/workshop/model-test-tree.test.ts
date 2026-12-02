// 树形菜单纯构建的行为测试：三种布局的分组、多模式候选的叶子展开与同值去重。
import { describe, expect, it } from "vitest";

import type { WorkshopWorkflowOption } from "~/lib/workshop/generation-client";

import { buildModelTree, modelTreeEntriesForKind, type ModelTreeEntry } from "./model-test-tree";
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
    taskType: modes[0],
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

  it("按用途：用途 → 模式 → 模型 → 来源，对话没有模式层", () => {
    const tree = buildModelTree("kind", entries);
    expect(tree.map((node) => node.label)).toEqual(["图片", "视频", "对话"]);
    const image = tree[0];
    expect(image?.children.map((node) => node.label)).toEqual(["文生图", "图像编辑"]);
    const t2i = image?.children[0];
    expect(t2i?.children.map((node) => node.label)).toEqual(["z-image", "agnes-image"]);
    const zImage = t2i?.children[0];
    expect(zImage?.children.map((node) => node.label)).toEqual(["磁盘", "云端"]);
    expect(zImage?.children.map((node) => node.children[0]?.entry?.value)).toEqual([
      "wf::wf1",
      "wf::wf3",
    ]);
    const chat = tree[2];
    expect(chat?.children[0]?.label).toBe("minimax_h3");
    expect(chat?.children[0]?.children[0]?.children[0]?.entry?.value).toBe("minimax_h3");
  });

  it("按来源：磁盘 / 官方 / 云端 / 远端 / 本地各自按用途与模式展开", () => {
    const tree = buildModelTree("source", entries);
    expect(tree.map((node) => node.label)).toEqual(["磁盘", "官方", "云端", "远端", "本地"]);
    const disk = tree[0];
    expect(disk?.key).toBe("source:disk");
    expect(disk?.children.map((node) => node.label)).toEqual(["图片"]);
    expect(
      disk?.children[0]?.children[0]?.children[0]?.children[0]?.children[0]?.entry?.value,
    ).toBe("wf::wf1");
    const official = tree[1];
    expect(official?.children[0]?.children[0]?.label).toBe("图像编辑");
    expect(
      official?.children[0]?.children[0]?.children[0]?.children[0]?.children[0]?.entry?.value,
    ).toBe("wf::wf2");
    const remoteGroup = tree[3];
    expect(remoteGroup?.children.map((node) => node.label)).toEqual(["图片", "视频"]);
    expect(
      remoteGroup?.children[0]?.children[0]?.children[0]?.children[0]?.children[0]?.entry?.value,
    ).toBe("agnes");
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
    expect(t2i?.children.map((node) => node.children[0]?.entry?.value)).toEqual([
      "wf::wf1",
      "wf::wf3",
      "z-image-remote",
    ]);
  });

  it("按模型：同来源同模式同取值只出现一次", () => {
    const tree = buildModelTree("model", [...entries, entries[0]!]);
    const zImage = tree.find((node) => node.label === "z-image");
    const disk = zImage?.children[0]?.children.find((node) => node.label === "磁盘");
    expect(disk?.children).toHaveLength(1);
  });
});

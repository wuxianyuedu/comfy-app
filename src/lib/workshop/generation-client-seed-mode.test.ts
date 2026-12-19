// buildLibraryWorkflowInput 的 seed「控件后行为」四态下发（ISSUE #6514）。
// 独立成文件：主 generation-client.test.ts 已到 max-lines 档，这里只测契约 seedMode /
// 工作流 IO 条目 seedMode → `control_after_generate` 的三级优先（条目 > 契约 > 不发）。
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildLibraryWorkflowInput } from "./generation-client";

let detailFullResult: unknown;
let modeContractsResult: unknown = { contracts: [], configured: [] };
vi.mock("~/trpc/vanilla", () => ({
  vanillaApi: {
    workflow: {
      detailFull: {
        query: () => Promise.resolve(detailFullResult),
      },
    },
    llm: {
      modeContractsGet: {
        query: () => Promise.resolve(modeContractsResult),
      },
    },
  },
}));

afterEach(() => {
  vi.restoreAllMocks();
  detailFullResult = undefined;
  modeContractsResult = { contracts: [], configured: [] };
});

/** 一条把 seed 口连到节点 3 的 Flux3 最小读数；entrySeedMode = 工作流条目自己配的四态，
 *  defaultSeedMode = 工作流原图自带的 control_after_generate 默认值。 */
function wireSeed(entrySeedMode?: string, defaultSeedMode?: string) {
  detailFullResult = {
    id: "wf-1",
    name: "flux3",
    taskType: "T2I",
    defaultMode: "T2I",
    availableModes: ["T2I"],
    workflowIO: {
      "3::seed": {
        direction: "input",
        kind: "widget",
        nodeId: "3",
        name: "seed",
        type: "INT",
        ...(entrySeedMode === undefined ? {} : { seedMode: entrySeedMode }),
        ...(defaultSeedMode === undefined ? {} : { defaultSeedMode }),
      },
    },
    paramMap: { source: { "mode:T2I": { seed: "3::seed" } } },
    imageInputPorts: [],
  };
}

const cagOf = (
  inputs: Array<{ name: string; nodeId: string; value?: unknown }> | undefined,
): Array<{ name: string; value: unknown }> =>
  (inputs ?? [])
    .filter((i) => i.name === "control_after_generate")
    .map((i) => ({ name: i.name, value: i.value }));

describe("buildLibraryWorkflowInput 下发 seed 四态（ISSUE #6514）", () => {
  it("契约配的 seedMode → control_after_generate（random 折算成 randomize）", async () => {
    wireSeed();
    modeContractsResult = {
      contracts: [
        { mode: "T2I", inputs: ["prompt", "seed"], required: ["prompt"], seedMode: "random" },
      ],
      configured: [],
    };
    const result = await buildLibraryWorkflowInput("wf-1", { seed: 42 }, "T2I", ["prompt", "seed"]);
    expect(cagOf(result.input.workflowInputs)).toEqual([
      { name: "control_after_generate", value: "randomize" },
    ]);
  });

  it("工作流 IO 条目自己配了 seedMode 时压过契约默认", async () => {
    wireSeed("fixed");
    modeContractsResult = {
      contracts: [
        { mode: "T2I", inputs: ["prompt", "seed"], required: ["prompt"], seedMode: "increment" },
      ],
      configured: [],
    };
    const result = await buildLibraryWorkflowInput("wf-1", { seed: 42 }, "T2I", ["prompt", "seed"]);
    expect(cagOf(result.input.workflowInputs)).toEqual([
      { name: "control_after_generate", value: "fixed" },
    ]);
  });

  it("工作流原生 defaultSeedMode 也压过契约默认", async () => {
    wireSeed(undefined, "fixed");
    modeContractsResult = {
      contracts: [
        { mode: "T2I", inputs: ["prompt", "seed"], required: ["prompt"], seedMode: "increment" },
      ],
      configured: [],
    };
    const result = await buildLibraryWorkflowInput("wf-1", { seed: 42 }, "T2I", ["prompt", "seed"]);
    expect(cagOf(result.input.workflowInputs)).toEqual([
      { name: "control_after_generate", value: "fixed" },
    ]);
  });

  it("seed 口没连线时不下发（交给工作流图内默认值）", async () => {
    detailFullResult = {
      id: "wf-1",
      name: "flux3",
      taskType: "T2I",
      defaultMode: "T2I",
      availableModes: ["T2I"],
      workflowIO: {
        "3::seed": { direction: "input", kind: "widget", nodeId: "3", name: "seed", type: "INT" },
      },
      paramMap: null,
      imageInputPorts: [],
    };
    modeContractsResult = {
      contracts: [
        { mode: "T2I", inputs: ["prompt", "seed"], required: ["prompt"], seedMode: "random" },
      ],
      configured: [],
    };
    const result = await buildLibraryWorkflowInput("wf-1", { seed: 42 }, "T2I", ["prompt", "seed"]);
    expect(cagOf(result.input.workflowInputs)).toEqual([]);
  });

  it("契约与条目都没配四态时不下发", async () => {
    wireSeed();
    modeContractsResult = {
      contracts: [{ mode: "T2I", inputs: ["prompt", "seed"], required: ["prompt"] }],
      configured: [],
    };
    const result = await buildLibraryWorkflowInput("wf-1", { seed: 42 }, "T2I", ["prompt", "seed"]);
    expect(cagOf(result.input.workflowInputs)).toEqual([]);
  });
});

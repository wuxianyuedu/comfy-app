/**
 * FR-AL-04 资产快照 → 重生成计划（纯函数）用例：
 *   · 参数快照逐字段对照与预填；
 *   · 换种子确实换出新值且其余参数保持；
 *   · 工作流已删 / 端口改名（未匹配）如实点名，复用入队同一句未匹配读数；
 *   · 参考图不静默带入，单独提示重选。
 */
import { describe, expect, it } from "vitest";

import { buildAssetRegeneratePlan } from "./asset-regenerate";
import type {
  AssetRegenerateAssetInput,
  AssetRegenerateWorkflowContext,
} from "./asset-regenerate-types";

const IO = {
  "1::widget::prompt": {
    direction: "input" as const,
    kind: "widget",
    name: "text",
    nodeId: "1",
    type: "STRING",
  },
  "2::widget::negative": {
    direction: "input" as const,
    kind: "widget",
    name: "text",
    nodeId: "2",
    type: "STRING",
  },
  "3::widget::seed": {
    direction: "input" as const,
    kind: "widget",
    name: "seed",
    nodeId: "3",
    type: "INT",
  },
  "4::widget::aspect": {
    direction: "input" as const,
    kind: "widget",
    name: "aspect_ratio",
    nodeId: "4",
    options: ["16:9", "1:1"],
    type: "COMBO",
  },
};

const PARAM_MAP = {
  source: {
    "mode:T2I": {
      negative: "2::widget::negative",
      prompt: "1::widget::prompt",
      seed: "3::widget::seed",
      "size-aspect": "4::widget::aspect",
    },
  },
};

const ASSET_PARAMS: Record<string, unknown> = {
  seed: 871_224_519,
  workflow: "wf-1",
  workflowInputs: [{ name: "aspect_ratio", nodeId: "4", value: "16:9" }],
};

const ASSET: AssetRegenerateAssetInput = {
  id: "asset-1",
  mediaType: "image",
  name: "雨夜街景.png",
  negativePrompt: "模糊",
  params: ASSET_PARAMS,
  prompt: "霓虹雨夜的赛博朋克街景",
  sourceTaskId: "task-1",
  workflowName: "flux-dev",
};

function context(over: Partial<AssetRegenerateWorkflowContext> = {}) {
  return {
    contracts: null,
    io: IO,
    mode: "T2I",
    paramMap: PARAM_MAP,
    workflowFound: true,
    workflowId: "wf-1",
    workflowMessage: null,
    workflowName: "flux-dev",
    ...over,
  } satisfies AssetRegenerateWorkflowContext;
}

describe("buildAssetRegeneratePlan — 参数快照对照与预填", () => {
  it("逐字段给出快照值 → 将要使用的值，预填载荷与快照一致", () => {
    const plan = buildAssetRegeneratePlan({ asset: ASSET, context: context() });
    expect(plan.canRegenerate).toBe(true);
    expect(plan.workflowFound).toBe(true);
    expect(plan.unmatched).toEqual([]);
    expect(plan.unmatchedMessage).toBeNull();
    expect(plan.prefill.inputs).toEqual({
      negative: "模糊",
      prompt: "霓虹雨夜的赛博朋克街景",
      seed: "871224519",
      "aspect-ratio": "16:9",
    });
    expect(plan.prefill.workflowId).toBe("wf-1");
    expect(plan.prefill.sourceAssetId).toBe("asset-1");
    expect(plan.prefill.sourceAssetName).toBe("雨夜街景.png");
    expect(plan.prefill.sourceTaskId).toBe("task-1");

    const byId = new Map(plan.fields.map((field) => [field.id, field]));
    expect(byId.get("workflow")?.status).toBe("same");
    expect(byId.get("prompt")).toMatchObject({
      nextValue: "霓虹雨夜的赛博朋克街景",
      snapshotValue: "霓虹雨夜的赛博朋克街景",
      status: "same",
    });
    expect(byId.get("negative")?.status).toBe("same");
    expect(byId.get("seed")?.snapshotValue).toBe("871224519");
    expect(byId.get("size")?.snapshotValue).toContain("aspect-ratio=16:9");
    expect(byId.get("size")?.status).toBe("same");
  });

  it("换种子再出一张：新种子与旧值不同，其余预填参数原样保留", () => {
    const plan = buildAssetRegeneratePlan({ asset: ASSET, context: context() });
    expect(plan.newSeed).not.toBe(871_224_519);
    expect(plan.newSeedPrefill).not.toBeNull();
    expect(plan.newSeedPrefill?.inputs).toEqual({
      ...plan.prefill.inputs,
      seed: String(plan.newSeed),
    });
  });

  it("传入的新种子恰好等于旧种子时也推进到下一个值", () => {
    const plan = buildAssetRegeneratePlan({
      asset: ASSET,
      context: context(),
      newSeed: 871_224_519,
    });
    expect(plan.newSeed).toBe(871_224_520);
  });
});

describe("buildAssetRegeneratePlan — 工作流不存在 / 端口改名", () => {
  it("工作流已不存在：逐字段标缺失，预填仍带参数并附警告，但不带 workflowId", () => {
    const plan = buildAssetRegeneratePlan({
      asset: ASSET,
      context: context({
        io: null,
        paramMap: null,
        workflowFound: false,
        workflowId: "wf-1",
        workflowMessage: "工作流已不存在或不可用（wf-1）；参数已带入测试模型，请重选模型后再生成",
        workflowName: null,
      }),
    });
    expect(plan.workflowFound).toBe(false);
    expect(plan.canRegenerate).toBe(true);
    expect(plan.unmatched).toEqual([]);
    expect(plan.unmatchedMessage).toBeNull();
    expect(plan.prefill.workflowId).toBeUndefined();
    expect(plan.prefill.inputs["prompt"]).toBe("霓虹雨夜的赛博朋克街景");
    expect(plan.warnings).toContain(
      "工作流已不存在或不可用（wf-1）；参数已带入测试模型，请重选模型后再生成",
    );
    const byId = new Map(plan.fields.map((field) => [field.id, field]));
    expect(byId.get("workflow")?.status).toBe("missing");
    expect(byId.get("workflow")?.message).toContain("工作流已不存在或不可用");
    expect(byId.get("prompt")?.status).toBe("missing");
    expect(byId.get("prompt")?.nextValue).toBe("未校验（工作流已不存在）");
  });

  it("端口改名 / 未连线：标出接不上的字段，复用入队同一句未匹配读数", () => {
    const plan = buildAssetRegeneratePlan({
      asset: ASSET,
      context: context({
        io: {
          "1::widget::prompt": IO["1::widget::prompt"],
          "2::widget::negative": IO["2::widget::negative"],
          "4::widget::aspect": IO["4::widget::aspect"],
        },
        paramMap: {
          source: {
            "mode:T2I": {
              negative: "2::widget::negative",
              prompt: "1::widget::prompt",
              "size-aspect": "4::widget::aspect",
            },
          },
        },
      }),
    });
    const seed = plan.fields.find((field) => field.id === "seed");
    expect(seed?.status).toBe("unmatched");
    expect(seed?.nextValue).toBe("接不上（沿用工作流默认值）");
    expect(plan.unmatched).toContain("seed");
    expect(plan.unmatchedMessage).toContain("种子");
    expect(plan.warnings).toContain(plan.unmatchedMessage);
    expect(plan.fields.find((field) => field.id === "prompt")?.status).toBe("same");
  });

  it("参考图不静默带入：计入字段提示但预填 inputs 不带图", () => {
    const asset: AssetRegenerateAssetInput = {
      ...ASSET,
      params: {
        ...ASSET_PARAMS,
        referenceImages: ["ref-a.png"],
      },
    };
    const plan = buildAssetRegeneratePlan({ asset, context: context({ mode: "I2I" }) });
    const ref = plan.fields.find((field) => field.id === "reference-image");
    expect(ref?.status).toBe("changed");
    expect(ref?.nextValue).toBe("需在测试模型重新选择");
    expect(plan.prefill.inputs["image"]).toBeUndefined();
  });

  it("手工上传资产（没有生成参数快照）不可重生成", () => {
    const plan = buildAssetRegeneratePlan({
      asset: {
        ...ASSET,
        negativePrompt: null,
        params: { sourceKey: "upload-key" },
        prompt: null,
        sourceTaskId: null,
        workflowName: null,
      },
      context: context({ workflowFound: false, workflowId: null, workflowMessage: null }),
    });
    expect(plan.canRegenerate).toBe(false);
    expect(plan.newSeed).toBeNull();
    expect(plan.newSeedPrefill).toBeNull();
  });
});

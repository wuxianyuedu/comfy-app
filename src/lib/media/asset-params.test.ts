import { describe, expect, it } from "vitest";

import {
  deriveAssetParamRows,
  hasGenerationParams,
  INTERNAL_ASSET_PARAM_KEYS,
  isInternalAssetParamKey,
} from "./asset-params";

describe("asset-params —— 内部记账键不算生成参数", () => {
  it("sourceKey 是内部记账键：不进参数表、不参与 hasGenerationParams", () => {
    expect(INTERNAL_ASSET_PARAM_KEYS).toContain("sourceKey");
    expect(isInternalAssetParamKey("sourceKey")).toBe(true);
    expect(isInternalAssetParamKey("prompt")).toBe(false);
    expect(deriveAssetParamRows({ sourceKey: "upload" })).toEqual([]);
    expect(hasGenerationParams({ sourceKey: "upload" })).toBe(false);
    /* 与 sourceKey 混在一起的真正生成参数仍要保留。 */
    expect(deriveAssetParamRows({ prompt: "雨夜", sourceKey: "x" })).toEqual([
      { label: "提示词", value: "雨夜" },
    ]);
    expect(hasGenerationParams({ prompt: "雨夜", sourceKey: "x" })).toBe(true);
  });

  it("空值 / 空串 / 非对象一律判无参数；workflowName 单独算一行", () => {
    expect(hasGenerationParams(null)).toBe(false);
    expect(hasGenerationParams({})).toBe(false);
    expect(hasGenerationParams({ prompt: "", seed: "" })).toBe(false);
    expect(deriveAssetParamRows(null, { workflowName: "flux-dev" })).toEqual([
      { label: "工作流", value: "flux-dev" },
    ]);
    expect(hasGenerationParams({ seed: 42, cfg: 4.5 })).toBe(true);
  });
});

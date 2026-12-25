// 影片镜头 params 键名约定：写入与核对共用同一份键，读侧形状收窄合法。
import { describe, expect, it } from "vitest";

import { SHOT_PARAM_KEYS, readShotCharacterIds } from "./shot-params";

describe("shot-params", () => {
  it("键名常量覆盖连续性与对白核对读取的字段（含生成时接力来源键）", () => {
    expect(SHOT_PARAM_KEYS).toEqual({
      anchors: "anchors",
      characterIds: "characterIds",
      continuityFromShotId: "continuityFromShotId",
      dialogue: "dialogue",
      lipSync: "lipSync",
      sceneHeading: "sceneHeading",
      sceneId: "sceneId",
      tailFrameShotId: "tailFrameShotId",
    });
  });

  it("readShotCharacterIds 只收字符串项，脏形状返回空数组", () => {
    expect(readShotCharacterIds({ characterIds: ["c1", 42, "c2", ""] })).toEqual(["c1", "c2", ""]);
    expect(readShotCharacterIds({ characterIds: "c1" })).toEqual([]);
    expect(readShotCharacterIds(null)).toEqual([]);
  });
});

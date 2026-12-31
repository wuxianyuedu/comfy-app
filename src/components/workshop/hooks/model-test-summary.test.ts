import { describe, expect, it } from "vitest";

import { summarizeGeneratingSessions } from "../model-test-config";

/* 左栏「生成中」标记（生成中索引）：聚合函数是纯派生（第①层），直接判
 * 三处读数的形状；接线由下面的 hook 用例判。 */
describe("summarizeGeneratingSessions：生成中索引（生成中索引）", () => {
  it("聚合各格生成中状态：模型集合 / 用途去重计数 / 模式计数；坏键与已结束的格跳过", () => {
    const index = summarizeGeneratingSessions({
      "image::T2I::wf::1": { generating: true },
      /* 同一模型在另一模式各开一格：模式各计一次，用途按模型去重不重复计。 */
      "image::I2I::wf::1": { generating: true },
      "image::T2I::agnes-image": { generating: true },
      "video::T2V::wf::2": { generating: true },
      "image::T2I::idle-model": { generating: false },
      "broken-key": { generating: true },
    });
    expect(index.models).toEqual(new Set(["wf::1", "agnes-image", "wf::2"]));
    expect(index.byKind).toEqual({ image: 2, video: 1, chat: 0 });
    expect(index.byMode).toEqual({
      "image::T2I": 2,
      "image::I2I": 1,
      "video::T2V": 1,
    });
  });

  it("空会话：三处读数归零", () => {
    const index = summarizeGeneratingSessions({});
    expect(index.models.size).toBe(0);
    expect(index.byKind).toEqual({ image: 0, video: 0, chat: 0 });
    expect(index.byMode).toEqual({});
  });
});

/** 导入期高耗时参数扫描（ISSUE #5148）：旧 thinking=true 与现状 max_length=8192 都要命中。 */
import { describe, expect, it } from "vitest";

import { pinnedParamRisks } from "./workflow-param-risks";

/** 仿 MiniMax H3 RAW：顶层子图 wrapper + definitions.subgraphs 里的 TextGenerateV2。 */
function captionGraph(thinking: unknown, maxLength: number) {
  return {
    nodes: [{ id: 23, type: "wrapper", inputs: [], widgets_values: [] }],
    definitions: {
      subgraphs: [
        {
          nodes: [
            {
              id: 15,
              type: "TextGenerateV2",
              inputs: [
                { name: "prompt", widget: { name: "prompt" } },
                { name: "max_length", widget: { name: "max_length" } },
                { name: "thinking", widget: { name: "thinking" } },
              ],
              widgets_values: ["一句提示词", maxLength, thinking],
            },
          ],
        },
      ],
    },
  };
}

describe("pinnedParamRisks", () => {
  it("thinking 开启命中警告（兼容字符串/数字形态）", () => {
    expect(pinnedParamRisks(captionGraph(true, 512))).toEqual([
      "节点 15 的 caption 扩写开启了 thinking（单条出图可达 5~11 分钟且极易超时）",
    ]);
    expect(pinnedParamRisks(captionGraph("on", 512))[0]).toContain("thinking");
    expect(pinnedParamRisks(captionGraph(1, 512))[0]).toContain("thinking");
  });

  it("thinking 关闭但 token 预算 8192 仍命中高预算警告", () => {
    const risks = pinnedParamRisks(captionGraph(false, 8192));
    expect(risks).toHaveLength(1);
    expect(risks[0]).toContain("8192");
  });

  it("thinking 关闭且预算合理 → 无警告", () => {
    expect(pinnedParamRisks(captionGraph(false, 512))).toEqual([]);
  });

  it("非 caption 节点与脏数据不误报、不抛", () => {
    expect(
      pinnedParamRisks({ nodes: [{ id: 1, type: "KSampler", widgets_values: [true, 8192] }] }),
    ).toEqual([]);
    expect(pinnedParamRisks(null)).toEqual([]);
    expect(pinnedParamRisks("bad")).toEqual([]);
  });
});

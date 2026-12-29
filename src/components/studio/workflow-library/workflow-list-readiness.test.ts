// 列表行就绪判据：对外参数与模型两条件同时成立才给绿 ✓。
import { describe, expect, it } from "vitest";

import { workflowListReadiness } from "./workflow-list-readiness";

/** 两口的封装状态夹具（只填判据用得到的字段）。 */
function encap(over: Partial<{ missingLabels: Array<string>; ready: boolean }> = {}) {
  const ready = over.ready ?? true;
  const missingLabels = over.missingLabels ?? [];
  const entry = {
    control: "text" as const,
    id: "prompt",
    label: "提示词",
    required: true,
    targetIoKey: null,
  };
  return {
    missingLabels,
    ready,
    resolvedCount: ready ? 2 : 0,
    entries: [entry, entry],
  };
}

describe("workflowListReadiness", () => {
  it("对外参数与模型都配好 ⇒ ready，悬停说明两项都配好", () => {
    const out = workflowListReadiness({ encapsulation: encap(), modelTags: ["z-image"] });
    expect(out.ready).toBe(true);
    expect(out.missing).toEqual([]);
    expect(out.hint).toContain("对外参数已配置");
    expect(out.hint).toContain("z-image");
  });

  it("对外参数配好但没挂模型标签 ⇒ 不 ready，缺口点名是模型", () => {
    const out = workflowListReadiness({ encapsulation: encap(), modelTags: [] });
    expect(out.ready).toBe(false);
    expect(out.missing).toHaveLength(1);
    expect(out.missing[0]).toContain("模型未配置");
    expect(out.hint).not.toContain("对外参数未配置");
  });

  it("modelTags 缺省（undefined）与空数组同判：模型未配置", () => {
    const out = workflowListReadiness({ encapsulation: encap(), modelTags: undefined });
    expect(out.ready).toBe(false);
    expect(out.hint).toContain("模型未配置");
  });

  it("两类都缺 ⇒ 悬停提示把两类缺口一起列出来", () => {
    const out = workflowListReadiness({
      encapsulation: encap({ ready: false, missingLabels: ["提示词", "尺寸"] }),
      modelTags: [],
    });
    expect(out.ready).toBe(false);
    expect(out.missing).toHaveLength(2);
    expect(out.hint).toContain("对外参数未配置：提示词、尺寸");
    expect(out.hint).toContain("模型未配置");
  });
});

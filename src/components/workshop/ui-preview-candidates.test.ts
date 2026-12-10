// 截图预习用的示例候选：开关关闭时零副作用，打开时给的是能被树消费的真条目。
import { afterEach, describe, expect, it, vi } from "vitest";

import { previewCandidateEntries } from "./ui-preview-candidates";

const KEY = "NEXT_PUBLIC_COMFYAPP_UI_PREVIEW_CANDIDATES";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("previewCandidateEntries", () => {
  it("开关不设时返回空数组（调用点分支恒不成立，行为与打开前一致）", () => {
    vi.stubEnv(KEY, undefined);
    expect(process.env[KEY]).toBeUndefined();
    expect(previewCandidateEntries()).toEqual([]);
  });

  it('开关置 "1" 时给出示例条目，且与真实树条目同形（能被 buildModelTree 消费）', () => {
    vi.stubEnv(KEY, "1");
    const entries = previewCandidateEntries();
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      /* 与 `ModelTreeEntry` 的必填面逐个对齐：树 / 分组 / 计数都直接读这几枚。 */
      expect(typeof entry.value).toBe("string");
      expect(entry.value).not.toBe("");
      expect(typeof entry.modelName).toBe("string");
      expect(entry.modelName).not.toBe("");
      expect(typeof entry.label).toBe("string");
      expect(typeof entry.local).toBe("boolean");
      expect(typeof entry.kind).toBe("string");
      expect(typeof entry.source).toBe("string");
      expect(typeof entry.mode).toBe("string");
    }
  });

  it("示例里同一模型有多个来源副本（形态改动要有内容可看）", () => {
    vi.stubEnv(KEY, "1");
    const entries = previewCandidateEntries();
    const names = entries.map((entry) => entry.modelName);
    expect(new Set(names).size).toBeLessThan(names.length);
  });
});

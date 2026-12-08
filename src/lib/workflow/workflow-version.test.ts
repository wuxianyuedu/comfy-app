// 工作流历史版本的纯逻辑（ISSUE #6355）：
//  1) reason 词表收窄：未知值不落到界面（不会被渲染成 `undefined`）；
//  2) 节点数读不出时给 null，而不是 0（0 会被读成「空工作流」）；
//  3) 相对时间的四档与坏输入；4) 一句话摘要的拼装。
import { describe, expect, it } from "vitest";

import {
  asVersionReason,
  countRawNodes,
  describeVersion,
  formatVersionAge,
  WORKFLOW_VERSION_REASONS,
} from "./workflow-version";

const NOW = new Date("2026-12-08T12:00:00.000Z");

describe("asVersionReason", () => {
  it("词表内的值原样返回", () => {
    for (const reason of WORKFLOW_VERSION_REASONS) {
      expect(asVersionReason(reason)).toBe(reason);
    }
  });

  it("词表外的值（含非字符串）回落到 update-json，不返回 undefined", () => {
    expect(asVersionReason("something-new")).toBe("update-json");
    expect(asVersionReason(null)).toBe("update-json");
    expect(asVersionReason(42)).toBe("update-json");
  });
});

describe("countRawNodes", () => {
  it("数顶层节点", () => {
    expect(countRawNodes({ nodes: [{}, {}, {}] })).toBe(3);
  });

  it("nodes 不是数组 / 结构不对 / 空值时给 null（不是 0）", () => {
    expect(countRawNodes({ nodes: "x" })).toBeNull();
    expect(countRawNodes({})).toBeNull();
    expect(countRawNodes(null)).toBeNull();
    expect(countRawNodes("not-json")).toBeNull();
  });
});

describe("formatVersionAge", () => {
  it("四档相对时间", () => {
    expect(formatVersionAge("2026-12-08T11:59:30.000Z", NOW)).toBe("刚刚");
    expect(formatVersionAge("2026-12-08T11:55:00.000Z", NOW)).toBe("5 分钟前");
    expect(formatVersionAge("2026-12-08T09:00:00.000Z", NOW)).toBe("3 小时前");
    expect(formatVersionAge("2026-12-05T12:00:00.000Z", NOW)).toBe("3 天前");
  });

  it("时间戳读不出来时如实说「时间未知」，不编一个数", () => {
    expect(formatVersionAge("not-a-date", NOW)).toBe("时间未知");
  });
});

describe("describeVersion", () => {
  it("原因 + 节点数 + 相对时间", () => {
    expect(
      describeVersion(
        { createdAt: "2026-12-08T09:00:00.000Z", id: "v1", nodeCount: 42, reason: "resync" },
        NOW,
      ),
    ).toBe("同步前的版本 · 42 个节点 · 3 小时前");
  });

  it("节点数读不出来时省掉那一段（不写成「0 个节点」）", () => {
    expect(
      describeVersion(
        { createdAt: "2026-12-08T09:00:00.000Z", id: "v1", nodeCount: null, reason: "restore" },
        NOW,
      ),
    ).toBe("还原前的版本 · 3 小时前");
  });
});

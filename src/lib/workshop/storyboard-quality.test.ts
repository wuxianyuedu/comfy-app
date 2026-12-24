/**
 * 分镜质量口径与镜头级审批（ISSUE #5216）：三条只读检查、引用可达、
 * 审批过滤与草图预设的纯函数契约。
 */
import { describe, expect, it } from "vitest";

import {
  approvableShotIds,
  characterIdsOf,
  checkStoryboardQuality,
  previewSizeOf,
  setShotApproved,
  shotSeedOf,
} from "./storyboard-quality";

describe("characterIdsOf", () => {
  it("只收非空 id，脏形状当没有角色", () => {
    expect(characterIdsOf([{ id: "c1" }, { id: "" }, null, 42])).toEqual(["c1"]);
    expect(characterIdsOf("c1")).toEqual([]);
  });
});

describe("checkStoryboardQuality", () => {
  const shots = [
    { characterIds: ["c1"], description: "雨夜街头", duration: 3, prompt: "霓虹倒影，电影感" },
    { characterIds: [], description: "清晨码头", duration: 4, prompt: "薄雾中的码头" },
  ];

  it("三条口径都满足时 0 问题", () => {
    expect(
      checkStoryboardQuality({ characterIds: ["c1", "c2"], shots, targetDurationSec: 7 }),
    ).toEqual([]);
  });

  it("角色指向不到 / 提示词与描述相同 / 总时长为 0 都点名", () => {
    const issues = checkStoryboardQuality({
      characterIds: [],
      shots: [{ characterIds: ["ghost"], description: "同一句", duration: 0, prompt: "同一句" }],
    });
    const text = issues.map((i) => i.message).join(" ");
    expect(text).toContain("不存在的角色 ghost");
    expect(text).toContain("提示词与画面描述相同");
    expect(text).toContain("时长之和为 0");
    expect(issues[0]?.index).toBe(1);
  });

  it("只有「角色指向不到」带可阻断标记，其余问题仍只记日志", () => {
    const issues = checkStoryboardQuality({
      characterIds: [],
      shots: [{ characterIds: ["ghost"], description: "同一句", duration: 0, prompt: "同一句" }],
    });
    expect(issues.filter((i) => i.kind === "unknown-character")).toHaveLength(1);
    expect(issues.filter((i) => i.kind === undefined)).toHaveLength(2);
  });

  it("台词超过语速预算时逐镜点名（ISSUE #5305），不阻断", () => {
    const issues = checkStoryboardQuality({
      characterIds: [],
      shots: [{ dialogue: "一".repeat(70), duration: 10, prompt: "x" }],
    });
    const text = issues.map((i) => i.message).join(" ");
    expect(text).toContain("第 1 镜");
    expect(text).toContain("超过 6 字/秒上限");
    expect(issues[0]?.index).toBe(1);
  });

  it("相邻镜景别同档/越轴时整表级点名（ISSUE #5308），不阻断", () => {
    const issues = checkStoryboardQuality({
      characterIds: [],
      shots: [
        { axisSide: "left", duration: 3, prompt: "a", shotType: "medium" },
        { axisSide: "right", duration: 3, prompt: "b", shotType: "medium" },
      ],
    });
    const text = issues.map((i) => i.message).join(" ");
    expect(text).toContain("景别同档");
    expect(text).toContain("越轴");
    expect(issues.every((i) => i.index === 0)).toBe(true);
  });

  it("总时长与目标差一个量级时给出同量级提示", () => {
    const issues = checkStoryboardQuality({
      characterIds: [],
      shots: [{ duration: 300, prompt: "x" }],
      targetDurationSec: 7,
    });
    expect(issues.map((i) => i.message).join(" ")).toContain("不在同一量级");
  });
});

describe("approvableShotIds", () => {
  it("显式 false 才挡下，历史镜头缺省视为已批准", () => {
    expect(
      approvableShotIds([{ approved: false, id: "a" }, { id: "b" }, { approved: true, id: "c" }]),
    ).toEqual({ blocked: ["a"], ids: ["b", "c"] });
  });
});

describe("setShotApproved", () => {
  it("只翻 approved 一个键，返回新数组、不改原对象、不动其他镜头", () => {
    const original = [
      { id: "a", prompt: "手改的提示词" },
      { approved: false, id: "b", prompt: "另一镜" },
    ];
    const next = setShotApproved(original, "a", false);
    expect(next).not.toBe(original);
    expect(next[0]).toEqual({ approved: false, id: "a", prompt: "手改的提示词" });
    expect(next[1]).toBe(original[1]);
    /* 原数组与原对象不被改写 */
    expect(original[0]).toEqual({ id: "a", prompt: "手改的提示词" });
    expect(original[1]?.approved).toBe(false);
  });

  it("approved=true 可撤销驳回", () => {
    const original = [{ approved: false, id: "a" }];
    expect(setShotApproved(original, "a", true)).toEqual([{ approved: true, id: "a" }]);
  });

  it("找不到 id 返回同内容的新数组（不改原数组）", () => {
    const original = [{ id: "a" }];
    const next = setShotApproved(original, "ghost", false);
    expect(next).toEqual(original);
    expect(next).not.toBe(original);
    expect(original).toEqual([{ id: "a" }]);
  });

  it("与 approvableShotIds 串联：驳回进 blocked、批准回到 ids", () => {
    const shots = [{ id: "a" }, { id: "b" }];
    const rejected = setShotApproved(shots, "a", false);
    expect(approvableShotIds(rejected)).toEqual({ blocked: ["a"], ids: ["b"] });
    expect(approvableShotIds(setShotApproved(rejected, "a", true)).blocked).toEqual([]);
  });
});

describe("previewSizeOf", () => {
  it("保留比例压到草图档，外来尺寸不抛", () => {
    expect(previewSizeOf({ size: { ratio: "16:9", clarity: "2k", multiple: 64 } })).toEqual({
      clarity: "0.25M",
      multiple: 64,
      ratio: "16:9 横屏",
    });
    expect(previewSizeOf(null).clarity).toBe("0.25M");
  });
});

describe("shotSeedOf", () => {
  it("只收非负安全整数，缺省 / 脏值当未定种", () => {
    expect(shotSeedOf({ seed: 0 })).toBe(0);
    expect(shotSeedOf({ seed: 42 })).toBe(42);
    expect(shotSeedOf({ seed: -1 })).toBeNull();
    expect(shotSeedOf({ seed: 1.5 })).toBeNull();
    expect(shotSeedOf({ seed: "42" })).toBeNull();
    expect(shotSeedOf(null)).toBeNull();
  });
});

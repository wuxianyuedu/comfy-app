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
  repairableStoryboardIssues,
  setShotApproved,
  shotGenerationBlockers,
  shotSeedOf,
  storyboardDurationReadout,
  summarizeStoryboardQuality,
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

  it("致命项带 blocking、提示项带 warning：角色引用不可达 / 时长为 0 / 提示词同描述", () => {
    const issues = checkStoryboardQuality({
      characterIds: [],
      shots: [{ characterIds: ["ghost"], description: "同一句", duration: 0, prompt: "同一句" }],
    });
    expect(issues.filter((i) => i.kind === "unknown-character")).toHaveLength(1);
    expect(issues.find((i) => i.message.includes("不存在的角色 ghost"))).toMatchObject({
      kind: "unknown-character",
      severity: "blocking",
    });
    expect(issues.find((i) => i.message.includes("提示词与画面描述相同"))?.severity).toBe(
      "warning",
    );
    expect(issues.find((i) => i.message.includes("时长之和为 0"))?.severity).toBe("blocking");
  });

  it("没有分镜镜头 ⇒ 整表级 blocking，点名无分镜", () => {
    const issues = checkStoryboardQuality({ characterIds: [], shots: [] });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ index: 0, severity: "blocking" });
    expect(issues[0]?.message).toContain("没有分镜镜头");
  });

  it("全部镜头都没有关联角色 ⇒ blocking；只要有一镜带角色就不触发", () => {
    const allEmpty = checkStoryboardQuality({
      characterIds: ["c1"],
      shots: [
        { characterIds: [], duration: 3, prompt: "a" },
        { characterIds: [], duration: 4, prompt: "b" },
      ],
    });
    expect(allEmpty.find((i) => i.message.includes("全部镜头都没有关联角色"))?.severity).toBe(
      "blocking",
    );
    const oneHasCharacter = checkStoryboardQuality({
      characterIds: ["c1"],
      shots: [
        { characterIds: ["c1"], duration: 3, prompt: "a" },
        { characterIds: [], duration: 4, prompt: "b" },
      ],
    });
    expect(oneHasCharacter).toEqual([]);
  });

  it("台词超过语速预算时逐镜点名，仍是 warning", () => {
    const issues = checkStoryboardQuality({
      characterIds: ["c1"],
      shots: [{ characterIds: ["c1"], dialogue: "一".repeat(70), duration: 10, prompt: "x" }],
    });
    const text = issues.map((i) => i.message).join(" ");
    expect(text).toContain("第 1 镜");
    expect(text).toContain("超过 6 字/秒上限");
    expect(issues[0]?.index).toBe(1);
    expect(issues[0]?.severity).toBe("warning");
  });

  it("相邻镜景别同档只 warn，越轴升为 blocking 并进入定向重拆清单", () => {
    const issues = checkStoryboardQuality({
      characterIds: ["c1"],
      shots: [
        {
          axisSide: "left",
          characterIds: ["c1"],
          duration: 3,
          prompt: "a",
          screenDirection: "toward-right",
          shotType: "medium",
        },
        {
          axisSide: "right",
          characterIds: ["c1"],
          duration: 3,
          prompt: "b",
          screenDirection: "toward-left",
          shotType: "medium",
        },
      ],
    });
    const text = issues.map((i) => i.message).join(" ");
    expect(text).toContain("景别同档");
    expect(text).toContain("越轴");
    expect(issues.find((i) => i.kind === "shot-scale-flat")?.severity).toBe("warning");
    expect(
      issues.filter((i) => i.kind === "axis-violation").every((i) => i.severity === "blocking"),
    ).toBe(true);
    const repairable = repairableStoryboardIssues(issues);
    expect(repairable.some((i) => i.kind === "axis-violation")).toBe(true);
    expect(repairable.some((i) => i.kind === "shot-scale-flat")).toBe(true);
  });

  it("总时长与目标差一个量级是 blocking 且可被定向重拆修正", () => {
    const issues = checkStoryboardQuality({
      characterIds: ["c1"],
      shots: [{ characterIds: ["c1"], duration: 300, prompt: "x" }],
      targetDurationSec: 7,
    });
    expect(issues.find((i) => i.message.includes("不在同一量级"))).toMatchObject({
      kind: "duration-scale",
      severity: "blocking",
    });
  });

  it("重复 id / 重复镜号 / 悬空 sceneId 都是 blocking，且与角色引用同一把尺", () => {
    const issues = checkStoryboardQuality({
      characterIds: ["c1"],
      sceneIds: ["sc1"],
      shots: [
        { characterIds: ["c1"], duration: 3, id: "s1", index: 1, sceneId: "sc1" },
        { characterIds: ["ghost"], duration: 3, id: "s1", index: 1, sceneId: "ghost-scene" },
      ],
    });
    const text = issues.map((i) => i.message).join(" ");
    expect(text).toContain("镜头 id 重复：s1");
    expect(text).toContain("镜号重复：1");
    expect(text).toContain("不存在的角色 ghost");
    expect(text).toContain("不存在的场景 ghost-scene");
    expect(issues.filter((i) => i.severity === "blocking")).toHaveLength(4);
  });

  it("未提供场景清单时不新增悬空 sceneId 判据", () => {
    expect(
      checkStoryboardQuality({
        characterIds: ["c1"],
        shots: [{ characterIds: ["c1"], duration: 3, id: "s1", index: 1, sceneId: "unknown" }],
      }),
    ).toEqual([]);
  });
});

describe("summarizeStoryboardQuality / shotGenerationBlockers", () => {
  it("按 severity 拆成 blocking / warnings 消息串", () => {
    const summary = summarizeStoryboardQuality(
      checkStoryboardQuality({
        characterIds: [],
        shots: [{ characterIds: ["ghost"], description: "同句", duration: 0, prompt: "同句" }],
      }),
    );
    expect(summary.blocking.join(" ")).toContain("不存在的角色 ghost");
    expect(summary.warnings.join(" ")).toContain("提示词与画面描述相同");
  });

  it("驳回、本镜 blocking 与整表级 blocking 都拒绝，其他镜的 blocking 不误伤", () => {
    const shots = [
      { characterIds: ["c1"], duration: 3, id: "s1", index: 1 },
      { approved: false, characterIds: ["c1"], duration: 3, id: "s2", index: 2 },
      { characterIds: ["ghost"], duration: 3, id: "s3", index: 3 },
    ];
    const issues = checkStoryboardQuality({ characterIds: ["c1"], shots });
    expect(shotGenerationBlockers({ issues, shots, shotId: "s1" })).toEqual([]);
    expect(shotGenerationBlockers({ issues, shots, shotId: "s2" }).join(" ")).toContain(
      "已被人工驳回",
    );
    expect(shotGenerationBlockers({ issues, shots, shotId: "s3" }).join(" ")).toContain(
      "不存在的角色 ghost",
    );
    const globalIssues = checkStoryboardQuality({
      characterIds: ["c1"],
      shots: [{ characterIds: ["c1"], duration: 0, id: "s1", index: 1 }],
    });
    expect(
      shotGenerationBlockers({ issues: globalIssues, shots, shotId: "s1" }).join(" "),
    ).toContain("时长之和为 0");
  });
});

describe("storyboardDurationReadout", () => {
  it("目标 180 秒、总时长 60 秒时给出偏差读数；未设目标返回 null", () => {
    const readout = storyboardDurationReadout([{ duration: 60 }], 180);
    expect(readout).toMatchObject({
      deviationPct: -66.7,
      deviationSec: -120,
      targetSec: 180,
      totalSec: 60,
    });
    expect(readout?.message).toBe("分镜总时长 60s / 目标 180s（偏差 -120s，-66.7%）");
    expect(storyboardDurationReadout([{ duration: 60 }], null)).toBeNull();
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

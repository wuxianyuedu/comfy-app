/**
 * 镜头级生产看板数据层（ISSUE #5513 / G-BOARD / #5486）：状态汇总与筛选的纯函数契约。
 */
import { describe, expect, it } from "vitest";

import { BOARD_STAGES, boardFilterShots, boardStageCounts } from "./board-summary";
import type { BoardShotInput } from "./board-summary";

const shots: Array<BoardShotInput> = [
  { blockedReason: "等定妆照", id: "shot-1", owner: "甲", reworkCount: 2, stage: "image" },
  { id: "shot-2", owner: "甲", stage: "video" },
  { id: "shot-3", owner: "乙", reworkCount: 1, stage: "image" },
];

describe("boardStageCounts", () => {
  it("8 档固定计数，缺失档为 0", () => {
    const counts = boardStageCounts(shots);
    expect(counts).toHaveLength(8);
    expect(counts.map((row) => row.stage)).toEqual([...BOARD_STAGES]);
    expect(counts.find((row) => row.stage === "image")?.count).toBe(2);
    expect(counts.find((row) => row.stage === "video")?.count).toBe(1);
    expect(counts.find((row) => row.stage === "script")?.count).toBe(0);
  });

  it("脏状态归 script，不丢镜头", () => {
    const counts = boardStageCounts([{ id: "shot-x", stage: "unknown" }]);
    expect(counts.find((row) => row.stage === "script")?.count).toBe(1);
  });
});

describe("boardFilterShots", () => {
  it("按 stage / owner 筛选", () => {
    expect(boardFilterShots(shots, { stage: "image" }).map((shot) => shot.id)).toEqual([
      "shot-1",
      "shot-3",
    ]);
    expect(boardFilterShots(shots, { owner: "甲" }).map((shot) => shot.id)).toEqual([
      "shot-1",
      "shot-2",
    ]);
  });

  it("只看阻塞 / 只看返修，条件间为与关系", () => {
    expect(boardFilterShots(shots, { onlyBlocked: true }).map((shot) => shot.id)).toEqual([
      "shot-1",
    ]);
    expect(boardFilterShots(shots, { onlyRework: true }).map((shot) => shot.id)).toEqual([
      "shot-1",
      "shot-3",
    ]);
    expect(boardFilterShots(shots, { onlyBlocked: true, owner: "乙" })).toEqual([]);
  });
});

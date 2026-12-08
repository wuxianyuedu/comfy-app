// 「同步之后对比没刷新」这一格的判据（ISSUE #6354）。
//
// 对比页签读的是「此刻库里的这一行 vs 目标行」，而这份结果算完就躺在
// react-query 里 30s。同步改了库里的行之后，界面必须能分辨「真的没改」与
// 「算的时候还没改」—— 否则用户点完同步，看到的还是一串已经不存在了的改动。

import { describe, expect, it } from "vitest";

import { DISK_CURRENT_TARGET_ID } from "~/lib/workflow/workflow-list-types";

import { isDiffStale, resolveDiffDiskDirty } from "./use-workflow-diff";

const fresh = {
  diskDirty: false,
  fetching: false,
  hasData: true,
  targetId: "wf-official",
  targetIsSelf: false,
};

describe("isDiffStale：这份对比是不是改写之前算的", () => {
  it("首帧（数据还没到）不算过期 —— 那是「还没算」，视图另有加载态", () => {
    expect(isDiffStale({ ...fresh, hasData: false, fetching: true })).toBe(false);
  });

  it("后台重取进行中 ⇒ 眼前这份就是旧的", () => {
    expect(isDiffStale({ ...fresh, fetching: true })).toBe(true);
  });

  it("刚同步完那一帧：dirty 已翻回 false，目标却还停在「磁盘当前内容」⇒ 过期", () => {
    expect(isDiffStale({ ...fresh, diskDirty: false, targetId: DISK_CURRENT_TARGET_ID })).toBe(
      true,
    );
  });

  it("磁盘确实还 dirty、目标也是磁盘当前内容 ⇒ 这份读数当下成立，不过期", () => {
    expect(isDiffStale({ ...fresh, diskDirty: true, targetId: DISK_CURRENT_TARGET_ID })).toBe(
      false,
    );
  });

  it("目标行就是本行自己（同名同源重链）⇒ 任一边被改写都会失真，判过期", () => {
    expect(isDiffStale({ ...fresh, targetIsSelf: true })).toBe(true);
  });

  it("干净状态不过期（后台没在取、目标行也不是自己）", () => {
    expect(isDiffStale(fresh)).toBe(false);
  });
});

describe("resolveDiffDiskDirty：「磁盘当前内容」这枚 chip 该不该在", () => {
  it("行确实 dirty ⇒ 给 chip（同步前看得清改了哪些）", () => {
    expect(resolveDiffDiskDirty(true, undefined)).toBe(true);
  });

  it("同步完 dirty 已翻回 false ⇒ chip 收回去，不留「未同步」的自相矛盾", () => {
    expect(resolveDiffDiskDirty(false, "wf-official")).toBe(false);
  });

  it("选中的仍是磁盘当前内容（列表那一帧还没刷到）⇒ 保持 chip，不让目标凭空消失", () => {
    expect(resolveDiffDiskDirty(false, DISK_CURRENT_TARGET_ID)).toBe(true);
  });
});

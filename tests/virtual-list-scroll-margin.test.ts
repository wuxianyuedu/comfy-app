/**
 * 虚拟列表 scrollMargin 的回归守卫（#5132 / #5414）：
 *
 * - #5132：`scrollMargin` 必须在 render 期读真实 `offsetTop`；读成 0 会让虚拟项
 *   整体偏移，现场是「排队中」列表顶部一大块空白、只露出最后一行。
 * - #5414：读对了还不够 —— `VirtualItem.start` 已含 scrollMargin，渲染进
 *   列表容器时必须再减掉它，否则整列下移 offsetTop 那么多，历史页日期分组下方
 *   空出约 100px（`@tanstack/virtual-core@3.19.7` 的 start 含 scrollMargin、
 *   getTotalSize 却已减去它，两处口径相反）。
 *
 * jsdom 里 offsetTop / clientHeight 恒 0，行为用例抓不到；这里钉住已验证的写法。
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { virtualRowOffset } from "~/components/ui/virtual-row-offset";

const ROOT = process.cwd();
const files = [
  "src/components/studio/queue/QueueRowVirtualList.tsx",
  "src/components/studio/history/HistoryVirtualCardGrid.tsx",
  "src/components/studio/canvas/ProjectOutputsParts.tsx",
];

describe("虚拟列表 scrollMargin 取真实布局（#5132）", () => {
  for (const file of files) {
    it(`${file} 在 render 期读 offsetTop，不在 ref 回调里量一次`, () => {
      const src = fs.readFileSync(path.join(ROOT, file), "utf8");
      expect(src).toContain("listRef.current?.offsetTop ?? 0");
      expect(src).not.toContain("setScrollMargin");
    });
  }
});

describe("虚拟行落点要减掉 scrollMargin（#5414）", () => {
  for (const file of files) {
    it(`${file} 用共享换算把行放回列表容器坐标`, () => {
      const src = fs.readFileSync(path.join(ROOT, file), "utf8");
      expect(src).toContain("virtualRowOffset(vi.start, scrollMargin)");
      expect(src).not.toContain("translateY(${vi.start}px)");
    });
  }

  it("首行落在容器原点（start 含 scrollMargin，容器自身也位于该偏移处）", () => {
    expect(virtualRowOffset(120, 120)).toBe(0);
  });

  it("后续行只保留相对首行的距离", () => {
    expect(virtualRowOffset(220, 120)).toBe(100);
  });

  it("没有 scrollMargin 时原样返回", () => {
    expect(virtualRowOffset(42, 0)).toBe(42);
  });
});

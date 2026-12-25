/**
 * `--gh-logs` 失败窗口**默认不截断**的判据（独立文件，避开
 * `ship-gh-logs.test.ts` 的 R5 收缩棘轮）。
 *
 * 现场：PR 的 heavy-gates 失败窗口 154 行 / 21188 字节，12 KiB 旧预算吞掉中间 67 行，
 * 断链 import 的 `· <文件>:<行> → "<spec>"` 证据行正好在被省略那段；台面上只剩
 * 「判据红：断链 import(硬闸)（退出码 1 · 4 行输出）」而看不到真凶。
 */
import { describe, expect, it } from "vitest";

import {
  renderFailureWindow,
  SHIP_WINDOW_MAX_BYTES,
  shipFailureWindow,
} from "../scripts/ship/ship-gh-logs.mjs";

describe("失败窗口默认不截断：中段证据行不落进省略区", () => {
  it("默认预算无限，再长的窗口也完整输出，中段证据行可见", () => {
    const evidence = '  · src/foo.ts:8 → "~/missing"';
    const lines = [
      ...Array.from({ length: 150 }, (_, i) => `line-${String(i)}`),
      evidence,
      ...Array.from({ length: 150 }, (_, i) => `tail-${String(i)}`),
    ];
    expect(SHIP_WINDOW_MAX_BYTES).toBe(Number.POSITIVE_INFINITY);
    const win = shipFailureWindow(lines);
    expect(win.truncated).toBe(false);
    expect(win.omittedLines).toBe(0);
    expect(win.shownLines).toBe(lines.length);
    const text = renderFailureWindow("job「heavy-gates」", win).join("\n");
    expect(text).toContain(evidence);
    expect(text).toContain("完整输出");
    expect(text).toContain("未截断");
    expect(text).not.toContain("省略");
  });

  it("显式给预算时仍可按 head/tail 截断（保留能力，供将来预算场景）", () => {
    const lines = Array.from({ length: 5000 }, (_, i) => `line-${String(i)}`);
    const win = shipFailureWindow(lines, 300);
    expect(win.truncated).toBe(true);
    expect(win.omittedLines).toBe(5000 - win.shownLines);
    expect(renderFailureWindow("step「超长」", win).join("\n")).toContain("已截断");
  });
});

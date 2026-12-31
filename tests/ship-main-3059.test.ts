import fs from "node:fs";
import { describe, expect, it } from "vitest";

import { CODE } from "../scripts/ship/ship-core.mjs";
import { main } from "../scripts/ship/ship.mjs";
import { fake, overrideRun, proofRoot } from "./helpers/ship-main-fixtures";

const H = "#";

describe("ISSUE 3059：is_merged / state 缺键三态分型 —— 走 main() 整链的三格", () => {
  it("落地守卫（\u00232250 路径）：closed 清单里 sha 相同但 is_merged 缺键 ⇒ 退 5，不建幽灵 PR", async () => {
    const { tmpRoot, gitDir } = proofRoot("3059-landed-unknown");
    try {
      const heard: Array<string> = [];
      const base = fake({ chain: true });
      const run = overrideRun(base, {
        "--state open": '{"status":200,"data":[]}',
        "--state closed":
          '{"status":200,"data":[{"number":2237,"head":{"sha":"d02ec96364d5f3713b77c91b0d3fe789878f1747"},"title":"旧的那条"}]}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        env: {},
        args: [],
      });
      expect(code).toBe(CODE.READOUT_MISSING);
      const all = heard.join("\n");
      expect(all).toContain("落地判读缺数");
      expect(all).toContain(`PR ${H}2237`);
      expect(all).toContain("退 5 READOUT_MISSING");
      /* 没读数 ⇒ 一次都不许发建 PR 那一跳。 */
      expect(base.calls.some((c) => c.includes("post-pull"))).toBe(false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("合并后回读缺 is_merged 键 ⇒ 退 5，不按「没合上」落红（行为变更：此前退 1）", async () => {
    const { tmpRoot, gitDir } = proofRoot("3059-merge-unknown");
    try {
      const heard: Array<string> = [];
      const base = fake({ chain: true });
      const run = overrideRun(base, {
        "get-pull":
          '{"status":200,"data":{"number":777,"mergeable_state":"mergeable","state":"open","title":"fix(ship): 阶段进度"}}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        env: {},
        args: ["--merge"],
      });
      expect(code).toBe(CODE.READOUT_MISSING);
      const all = heard.join("\n");
      expect(all).toContain("回读 is_merged=(缺键)");
      expect(all).toContain("缺 `is_merged` 键");
      expect(all).toContain("退 5 READOUT_MISSING");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("关单回读缺 state 键 ⇒ 退 5，不按「没关成」落红", async () => {
    const { tmpRoot, gitDir } = proofRoot("3059-close-unknown");
    try {
      const heard: Array<string> = [];
      const base = fake({ chain: true, branchSubjects: [`fix(ship): 阶段进度 (${H}3083)`] });
      const run = overrideRun(base, {
        "update-issue": '{"status":200,"data":{}}',
        "get-issue": '{"status":200,"data":{"state_reason":"completed"}}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        env: {},
        args: ["--merge", "--close-issue"],
      });
      expect(code).toBe(CODE.READOUT_MISSING);
      const all = heard.join("\n");
      expect(all).toContain("state=(缺键)");
      expect(all).toContain("回读缺 `state` 键 ⇒ 关没关成**没有读数**");
      expect(all).toContain("退 5 READOUT_MISSING");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});

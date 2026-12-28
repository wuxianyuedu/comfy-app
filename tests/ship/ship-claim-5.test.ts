// ship 的取数判据（原 `tests/ship.test.ts` 第三批分片，用例体逐行搬移、不重排）：ship-claim · 第 5 段。
import os from "node:os";
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import { runIssueAction } from "../../scripts/ship/ship-claim.mjs";
import { issueIo, scratch, slug, handle, opts } from "../helpers/ship-claim-fixtures";

const H = "#";

describe("ship-claim：领取 / 结束释放 / 我的领取列表（那次改动）" + " · 第 5 段", () => {
  it("--claim：先念「领取对象」读数（标题 / 状态 / 现有处理人）再动手（那次改动）", () => {
    const f = issueIo({ labels: ["处理人:someone-else"] });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claim", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.RED);
      const text = f.log.join("\n");
      const at = text.indexOf("领取对象");
      expect(at).toBeGreaterThan(-1);
      expect(text.slice(at)).toContain("领一张单试试");
      expect(text.slice(at)).toContain("someone-else");
      /* 读数在判决之前：先看到要领的是哪张，再看到「不领取」。 */
      expect(text.indexOf("已在 处理人")).toBeGreaterThan(at);
    } finally {
      s.cleanup();
    }
  });

  it("--claims：按 `处理人:` 标签列 open 的单子；空列表念「没有」", () => {
    const rows = [
      { number: 2187, priority: "P1", title: "领一张单试试" },
      { number: 2190, priority: "P2", title: "另一张" },
    ];
    const f = issueIo({ listRows: rows });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claims"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.calls[0]).toContain("--labels 处理人:yuedu-win");
      expect(f.calls[0]).toContain("--state open");
      expect(f.log.join("\n")).toContain("2 张");
      expect(f.log.join("\n")).toContain(`${H}2187 · P1 · 领一张单试试`);

      const empty = issueIo({ listRows: [] });
      const code2 = runIssueAction({
        run: empty.run,
        log: (l) => empty.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claims"]),
        mkTmp: s.mkTmp,
      });
      expect(code2).toBe(CODE.GREEN);
      expect(empty.log.join("\n")).toContain("没有你领取中的单子");
    } finally {
      s.cleanup();
    }
  });

  it("--claims：列表读不到 ⇒ 2，不念成「没有领取中的单子」", () => {
    const f = issueIo({ listFails: true });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claims"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.NOT_RUN);
      expect(f.log.join("\n")).not.toContain("没有你领取中的单子");
    } finally {
      s.cleanup();
    }
  });

  it("互斥：一次只做一件，且不与主流程（--merge / --close-issue / --branch…）同跑", () => {
    for (const argv of [
      ["--claim", "2187", "--release", "2188"],
      ["--claim", "2187", "--claims"],
      ["--claim", "2187", "--merge"],
      ["--release", "2187", "--close-issue", "2187"],
      ["--claim", "2187", "--branch", "feat/x"],
      ["--claim", "2187", "--only=commit"],
    ]) {
      const f = issueIo();
      const s = scratch();
      try {
        const code = runIssueAction({
          run: f.run,
          log: (l) => f.log.push(l),
          slug,
          cnbOk: true,
          handle,
          root: os.tmpdir(),
          opt: opts(argv),
          mkTmp: s.mkTmp,
        });
        expect(code, `argv=${argv.join(" ")}`).toBe(CODE.NOT_RUN);
        expect(f.calls, `argv=${argv.join(" ")} 不该碰平台`).toEqual([]);
      } finally {
        s.cleanup();
      }
    }
  });

  it("不像号 / 重复点名 ⇒ 2 并逐条点名，不去猜是哪一张", () => {
    for (const argv of [
      ["--claim", "abc"],
      ["--claim"],
      ["--claim", "2187", "--claim", "2188"],
      ["--release", "#x"],
    ]) {
      const f = issueIo();
      const s = scratch();
      try {
        const code = runIssueAction({
          run: f.run,
          log: (l) => f.log.push(l),
          slug,
          cnbOk: true,
          handle,
          root: os.tmpdir(),
          opt: opts(argv),
          mkTmp: s.mkTmp,
        });
        expect(code, `argv=${argv.join(" ")}`).toBe(CODE.NOT_RUN);
        expect(f.calls).toEqual([]);
      } finally {
        s.cleanup();
      }
    }
  });
});

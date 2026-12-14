/**
 * 「这枚 PR 还有没有内容」读数的判据（ISSUE #5475 / 规范 §13.6.5）。
 *
 * 这一格失效是**静默**的：读错方向不会弹错，只会让「零内容的僵尸 PR」继续以
 * `open` + `conflict` 的样子排在待合队列里（#5457 现场：两个人各自解同一处冲突）。
 * 所以这里钉四件事：
 *   ① 三态齐全，且 `unknown` 不许被读成另外两档（缺 patch / base 读不到 / 清单没答）；
 *   ② 「零内容」是**正面事实**：每一处改动都在 base 的当前内容里找得到才给 `diffless`；
 *   ③ 文件头那两行（`--- a/x` / `+++ b/x`）不算改动 —— 算进去每个文件都会凭空多两行；
 *   ④ 它一次也不关单、一次也不写平台（只发两条读命令）。
 */
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  classifyDiffless,
  classifyDiffsAgainstBase,
  parsePatchTouchedLines,
  readBaseFileLines,
  readPullDiffless,
  readPullFileDiffs,
} from "../scripts/ship/ship-diffless.mjs";
import { main } from "../scripts/ship/ship.mjs";

type FakeResult = {
  error: string | null;
  status: number;
  stderr: string;
  stdout: string;
};

/** 一处单文件 patch 的最小形状（真实 `list-pull-files` 的 `patch` 原文）。 */
function patchFor(from: string, to: string, body: Array<string>) {
  return [`--- a/${from}`, `+++ b/${to}`, "@@ -1,3 +1,3 @@", ...body].join("\n");
}

describe("parsePatchTouchedLines：只认增删行，文件头两行不算改动", () => {
  it("`` + `` / `` - `` 开头的行进清单，上下文行与 hunk 头不进", () => {
    const lines = parsePatchTouchedLines(patchFor("a.ts", "a.ts", ["-旧", "+新", " 上下文"]));
    expect(lines).toEqual([
      { file: "", side: "del", text: "旧" },
      { file: "", side: "add", text: "新" },
    ]);
  });

  it("负控制：把 `--- a/x` / `+++ b/x` 当成改动会让每个文件凭空多出两行", () => {
    const lines = parsePatchTouchedLines(patchFor("a.ts", "a.ts", ["-旧", "+新"]));
    expect(lines?.map((l) => l.text)).toEqual(["旧", "新"]);
    expect(lines?.some((l) => l.text.includes("a/a.ts") || l.text.includes("b/a.ts"))).toBe(false);
  });

  it("缺 patch / 空串 / 非字符串 ⇒ null（没有可比对的对象，不冒充「零改动」）", () => {
    expect(parsePatchTouchedLines(undefined)).toBeNull();
    expect(parsePatchTouchedLines(null)).toBeNull();
    expect(parsePatchTouchedLines("")).toBeNull();
    expect(parsePatchTouchedLines(42)).toBeNull();
  });
});

describe("readPullFileDiffs：清单形状三态，缺 patch 的文件单独记账", () => {
  it("`data` 是数组时逐文件解析", () => {
    const got = readPullFileDiffs({
      status: 200,
      data: [{ filename: "a.ts", patch: patchFor("a.ts", "a.ts", ["-旧", "+新"]) }],
    });
    expect(got.ok).toBe(true);
    expect(got.files).toHaveLength(1);
    expect(got.files[0]?.filename).toBe("a.ts");
    expect(got.noPatch).toEqual([]);
  });

  it("`data.data` 两级形状也认（分页端点偶尔多一层）", () => {
    const got = readPullFileDiffs({
      data: { data: [{ filename: "a.ts", patch: patchFor("a.ts", "a.ts", ["+新"]) }] },
    });
    expect(got.ok).toBe(true);
    expect(got.files).toHaveLength(1);
  });

  it("缺 patch 的文件进 noPatch（二进制 / 超大 diff）—— 不许被当成「零改动」", () => {
    const got = readPullFileDiffs({
      data: [
        { filename: "a.png", patch: null },
        { filename: "b.ts", patch: patchFor("b.ts", "b.ts", ["+新"]) },
      ],
    });
    expect(got.ok).toBe(true);
    expect(got.noPatch).toEqual(["a.png"]);
    expect(got.files.map((f) => f.filename)).toEqual(["b.ts"]);
  });

  it("清单没答 / 形状认不出 ⇒ ok:false（不是「没有文件」）", () => {
    expect(readPullFileDiffs(null).ok).toBe(false);
    expect(readPullFileDiffs({ data: "nope" }).ok).toBe(false);
  });
});

describe("classifyDiffsAgainstBase + classifyDiffless：三态缺一不可", () => {
  /* 一处增行（形状由 `readPullFileDiffs` 给出：已去掉 diff 前缀）。`side` 在
   * `classifyDiffsAgainstBase` 那里是二值联合，而夹具只走「读哪些行」这一半 ⇒ 用
   * `readPullFileDiffs` 真解析一次拿形状，别手写一个会退化成 `string` 的字面量。 */
  const parsed = readPullFileDiffs({
    status: 200,
    data: [{ filename: "a.ts", patch: patchFor("a.ts", "a.ts", ["+新"]) }],
  });
  const files = parsed.files;

  it("每一处改动都在 base 上 ⇒ diffless", () => {
    const against = classifyDiffsAgainstBase(files, () => ["旧的", "新", "别的"]);
    expect(against.found).toBe(1);
    expect(against.missing).toBe(0);
    expect(classifyDiffless(against, []).verdict).toBe("diffless");
  });

  it("至少一处改动 base 上没有 ⇒ has-content（正面事实）", () => {
    const against = classifyDiffsAgainstBase(files, () => ["旧的", "别的"]);
    expect(against.missing).toBe(1);
    expect(classifyDiffless(against, []).verdict).toBe("has-content");
  });

  it("负控制：base 文件读不到时**不**回空数组，回 null ⇒ unknown（不是 diffless）", () => {
    const got = readBaseFileLines(
      () => ({ status: 128, stdout: "", stderr: "fatal", error: null }),
      "abc123",
      "a.ts",
    );
    expect(got).toBeNull();
    const against = classifyDiffsAgainstBase(files, () => got);
    expect(against.ok).toBe(false);
    expect(against.unreadable).toEqual(["a.ts"]);
    expect(classifyDiffless(against, []).verdict).toBe("unknown");
  });

  it("缺 patch 的文件在场 ⇒ unknown（差异不全，不判零内容）", () => {
    const against = classifyDiffsAgainstBase(files, () => ["新"]);
    const decided = classifyDiffless(against, ["a.png"]);
    expect(decided.verdict).toBe("unknown");
    expect(decided.note).toContain("patch");
  });

  it("一处改动都没有 ⇒ unknown（平台上没有可比对的对象）", () => {
    const decided = classifyDiffless(
      classifyDiffsAgainstBase([], () => []),
      [],
    );
    expect(decided.verdict).toBe("unknown");
  });

  it("空 base 也是一个答案：改动都在、base 是空文件 ⇒ has-content（不是 diffless）", () => {
    const against = classifyDiffsAgainstBase(files, () => []);
    expect(classifyDiffless(against, []).verdict).toBe("has-content");
  });
});

describe("readPullDiffless：两条读命令，一次写动作都没有", () => {
  const makeRun = (json: unknown, baseLines: Array<string>) => {
    const calls: Array<string> = [];
    const run = (cmd: string, args: Array<string>): FakeResult => {
      calls.push([cmd, ...args].join(" "));
      if (cmd === "cnb") {
        return { status: 0, stdout: JSON.stringify(json), stderr: "", error: null };
      }
      if (cmd === "git" && args[0] === "show") {
        return { status: 0, stdout: baseLines.join("\n"), stderr: "", error: null };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    return { run, calls };
  };

  it("每一行都在 base 当前内容里 ⇒ diffless", () => {
    const { run, calls } = makeRun(
      {
        status: 200,
        data: [{ filename: "a.ts", patch: patchFor("a.ts", "a.ts", ["-旧", "+新"]) }],
      },
      ["新", "旧"],
    );
    const got = readPullDiffless({
      run,
      slug: "moon-read/comfy-app-t3",
      number: 5457,
      baseSha: "79fa95cf",
    });
    expect(got.verdict).toBe("diffless");
    expect(got.found).toBe(2);
    expect(got.missing).toBe(0);
    expect(calls.some((c) => c.startsWith("cnb pulls list-pull-files"))).toBe(true);
    expect(calls.some((c) => c === "git show 79fa95cf:a.ts")).toBe(true);
    for (const write of ["post-", "patch-pull", "merge-pull", "update-issue", "delete-"]) {
      expect(
        calls.some((c) => c.includes(write)),
        `发了写动作：${write}`,
      ).toBe(false);
    }
  });

  it("有一行 base 上没有 ⇒ has-content", () => {
    const { run } = makeRun(
      { status: 200, data: [{ filename: "a.ts", patch: patchFor("a.ts", "a.ts", ["+新"]) }] },
      ["旧的"],
    );
    expect(readPullDiffless({ run, slug: "s/r", number: 1, baseSha: "abc" }).verdict).toBe(
      "has-content",
    );
  });

  it("没拿到清单 ⇒ unknown，且不给结论", () => {
    const run = (): FakeResult => ({ status: 1, stdout: "", stderr: "boom", error: null });
    const got = readPullDiffless({ run, slug: "s/r", number: 1, baseSha: "abc" });
    expect(got.verdict).toBe("unknown");
    expect(got.note).toContain("没有结论");
  });
});

describe("--status 那一格：diffless 被念出来，且一次也不关单", () => {
  /** `--status` 的最小 io 夹具（只覆盖这一段要发的读命令）。 */
  function statusIo(opts: { baseFile?: Array<string>; files?: unknown; pull: unknown }) {
    const calls: Array<string> = [];
    const log: Array<string> = [];
    const ok = (stdout: string): FakeResult => ({ status: 0, stdout, stderr: "", error: null });
    const run = (cmd: string, args: Array<string>): FakeResult => {
      calls.push([cmd, ...args].join(" "));
      const key = args.join(" ");
      if (cmd === "cnb" && args[0] === "--version") {
        return ok("1.15.25");
      }
      if (cmd === "git" && key.includes("@{u}")) {
        return ok("");
      }
      if (cmd === "git" && key === "remote") {
        return ok("origin\n");
      }
      if (cmd === "git" && key.includes("symbolic-ref")) {
        return ok("refs/remotes/origin/master");
      }
      if (cmd === "git" && key.includes("--abbrev-ref")) {
        return ok("fix/5475");
      }
      if (cmd === "git" && key.includes("rev-parse --verify --quiet")) {
        return ok("d02ec9");
      }
      if (cmd === "git" && key.includes("get-url")) {
        return ok("https://cnb.cool/moon-read/comfy-app-t3\n");
      }
      if (cmd === "git" && args[0] === "show") {
        return ok((opts.baseFile ?? []).join("\n"));
      }
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "get-pull") {
        return ok(JSON.stringify(opts.pull));
      }
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "list-pulls") {
        return ok(JSON.stringify({ status: 200, data: [] }));
      }
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "list-pull-files") {
        return ok(JSON.stringify(opts.files ?? { status: 200, data: [] }));
      }
      if (cmd === "cnb" && args[0] === "build" && args[1] === "get-build-logs") {
        return ok(JSON.stringify({ status: 200, data: [] }));
      }
      if (cmd === "cnb" && args[0] === "issues" && args[1] === "get-issue") {
        return ok(JSON.stringify({ status: 200, data: { state: "open" } }));
      }
      return ok("");
    };
    return { run, calls, log };
  }

  const pullOpen = {
    status: 200,
    data: {
      number: "5457",
      state: "open",
      title: "fix(gates): 品牌浅底判据同批登记进钩子步骤注册表（#5433 #5437）",
      is_merged: false,
      mergeable_state: "mergeable",
      head: { ref: "refs/heads/pr-5451", sha: "4ff8e2b5ae5c0965856ecc5583281870f641a578" },
      base: { ref: "refs/heads/master", sha: "79fa95cfe7907cfb093fb918ed86413d98273f9d" },
      files: [{ filename: "pre-commit" }],
    },
  };

  const runMain = (f: ReturnType<typeof statusIo>) =>
    main({
      args: ["--status", "5457"],
      run: f.run,
      log: (l: string) => f.log.push(l),
      root: mkdtempSync(path.join(os.tmpdir(), "ship-diffless-test-")),
    });

  it("每一处改动 base 上都有 ⇒ 念 diffless 与下一动作（取舍要人点名）", async () => {
    const f = statusIo({
      pull: pullOpen,
      files: {
        status: 200,
        data: [
          {
            filename: "pre-commit",
            patch: patchFor("pre-commit", "pre-commit", ["-D(64)", "+D(65)"]),
          },
        ],
      },
      baseFile: ["D(65)", "D(64)"],
    });
    const code = await runMain(f);
    const text = f.log.join("\n");
    expect(code).toBe(4); /* 没有 build ⇒ CI 无终态，读数本身是齐的 */
    expect(text).toContain("内容：diffless");
    expect(text).toContain("base 上找不到 0 行");
    expect(text).toContain("下一动作是**取舍**");
    for (const write of ["post-", "patch-pull", "merge-pull", "update-issue", "delete-"]) {
      expect(
        f.calls.some((c) => c.includes(write)),
        `发了写动作：${write}`,
      ).toBe(false);
    }
  });

  it("base 上找不到那一行 ⇒ has-content（不念「零内容」）", async () => {
    const f = statusIo({
      pull: pullOpen,
      files: {
        status: 200,
        data: [{ filename: "pre-commit", patch: patchFor("pre-commit", "pre-commit", ["+新行"]) }],
      },
      baseFile: ["别的"],
    });
    await runMain(f);
    const text = f.log.join("\n");
    expect(text).toContain("内容：has-content");
    expect(text).not.toContain("下一动作是**取舍**");
  });

  it("平台没给 files 片段 ⇒ 念「没有结论」，不冒充零内容", async () => {
    const f = statusIo({
      pull: { status: 200, data: { ...pullOpen.data, files: undefined } },
    });
    await runMain(f);
    const text = f.log.join("\n");
    expect(text).toContain("没有结论");
    expect(text).not.toContain("内容：diffless");
    expect(f.calls.some((c) => c.includes("list-pull-files"))).toBe(false);
  });
});

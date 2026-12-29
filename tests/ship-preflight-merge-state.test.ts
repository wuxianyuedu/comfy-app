/**
 * 阶段 0 的**合并态复算**接线（ISSUE #5560）：`pnpm ship` 在推送前把
 * 「一处登记、人人改同一行」的那几份清单放到合并态上跑既有判据。
 *
 * 这一组钉的是**接线**，不是判据（判据自己那一格在 `ship-merge-state.test.ts`）：
 *   · 红 ⇒ 阶段 0 落 1 停手（与 D0 预跑同权：那是提交钩子看不见、只有平台看得见的红）；
 *   · 判据自己退 2 ⇒ 落「没跑起来」家族，**不念成红**；
 *   · 树造不出来 / 快照装配失败 ⇒ **没有结论**，既不念成红、也不念成绿；
 *   · 快照目录用完即删；
 *   · `--dry-run` ⇒ 念一句跳过，一条 git 命令都不发。
 *
 * 造树那一步在**本仓之外**放一个仓内占位 `tar`（`PATH` 的第一位）：`git archive`
 * 走适配层（假执行者，给空字节流），`spawnSync("tar")` 走真 `tar` —— 但解出来的是
 * 一棵空树，于是每条判据都会按自己的「扫描面 0 份」退 2。要让「真绿 / 真红」
 * 可判，占位 `tar` 直接把一份最小夹具树解出来（见 `tarStub`）。
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it, TestRunner } from "vitest";

import { parseArgs } from "../scripts/ship/ship-args.mjs";
import { runPreflightStage } from "../scripts/ship/ship-preflight.mjs";
import { CODE } from "../scripts/ship/ship-core.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

/** 这一条用例这次**真跑了**吗（vitest 5 的 `-t` 不跳未命中用例体，见 ship.test.ts 文件头）。 */
function ranThisCase(): boolean {
  return TestRunner.getCurrentTest()?.result?.state !== "skip";
}

type FakeResult = {
  error: string | null;
  status: number;
  stderr: string;
  stdout: string;
  /** 二进制档（`encoding: "buffer"`）的原字节 —— `git archive` 的 tar 流走这一路。 */
  stdoutBytes?: Buffer;
};

const ok = (stdout: string): FakeResult => ({ status: 0, stdout, stderr: "", error: null });

const FRESH_OK = JSON.stringify({
  code: 0,
  remoteChecked: true,
  remoteAgeMs: 1000,
  remoteDrifts: [],
  installDrift: null,
  envBroken: false,
});

const HOOK = [
  'run_group D0 "形态前置档" sh -c \'',
  'run "格式" node scripts/gates/check-format.cjs --staged',
  "'",
].join("\n");

const TREE = "b".repeat(40);

/**
 * 真 `tar` 的替身：把一份最小夹具树解到 `-C <dir>`。
 *
 * 为什么是替身而不是「让判据在一棵空树上跑」：空快照里两条判据都会退 2
 * （「扫描面一份文件都没扫到」），于是「红」与「绿」这两条接线根本走不到 ——
 * 而它们正是这一组要钉的东西。替身写的是**真 tar 解出来的那份内容**
 * （台账 + 判据的扫描面 + 账），判据本体仍是被测的真脚本（`--root` 指过来），
 * 所以「红不红只认判据自己的退出码」这条口径一字未动。
 */
const TAR_STUB = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const argv = process.argv.slice(2);
const i = argv.indexOf("-C");
const dir = i === -1 ? process.cwd() : argv[i + 1];
const files = JSON.parse(fs.readFileSync(process.env.SHIP_MERGE_STATE_FIXTURE, "utf8"));
// 清单（台账 / 阈值账）按合并态的版本落（cat-file 那一跳给的内容），其余是夹具的源码。
const blobs = fs.existsSync(process.env.SHIP_MERGE_STATE_BLOBS)
  ? JSON.parse(fs.readFileSync(process.env.SHIP_MERGE_STATE_BLOBS, "utf8"))
  : {};
for (const [rel, body] of Object.entries({ ...files, ...blobs })) {
  const target = path.join(dir, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, body);
}
`;

/**
 * 夹具：一份能让 `check-ts-nocheck-ledger.cjs` 判出**绿**的最小树。
 *
 * 台账只登记它扫描面上真实带着 `@ts-nocheck` 的那一份夹具脚本。
 */
function fixtureFiles(): Record<string, string> {
  return {
    "scripts/a.cjs": "// @ts-nocheck -- 夹具用：这一份故意不进类型面\nmodule.exports = {};\n",
    "scripts/gates/.ts-nocheck-baseline.json": `${JSON.stringify(
      {
        why: "夹具",
        whyNotCount: "夹具",
        files: [{ path: "scripts/a.cjs", reason: "夹具里唯一一份带 @ts-nocheck 的脚本" }],
      },
      null,
      2,
    )}\n`,
  };
}

/**
 * 合并态里那几份清单的默认内容（台账那一份与 `fixtureFiles()` 同一份事实）。
 *
 * 阈值账**刻意不进这一簇夹具**：它要判的是「账里每条都在源码里定位得到」，
 * 造一棵只有台账的树必然让它红 —— 而那不是这一组要钉的接线。真阈值账的绿/红
 * 由 `ship-merge-state.test.ts` 的真树那一格量（那里整份基线树都在）。
 */
function defaultBlobs(): Record<string, string> {
  const files = fixtureFiles();
  return {
    "scripts/gates/.ts-nocheck-baseline.json":
      files["scripts/gates/.ts-nocheck-baseline.json"] ?? "{}",
  };
}

/** `PATH` 的 `tar` 垫片（只建一次）：把参数原样转给 `$SHIP_MERGE_STATE_TAR` 那个夹具。 */
let shimDirCache: string | null = null;
function tarShim(): string {
  if (shimDirCache !== null && existsSync(shimDirCache)) {
    return shimDirCache;
  }
  const dir = mkdtempSync(path.join(os.tmpdir(), "ship-merge-tarshim-"));
  writeFileSync(path.join(dir, "tar"), '#!/bin/sh\nexec node "$SHIP_MERGE_STATE_TAR" "$@"\n', {
    mode: 0o755,
  });
  shimDirCache = dir;
  return dir;
}

async function withTarStub<T>(
  run: () => Promise<T>,
  files: Record<string, string>,
  blobs: Record<string, string>,
): Promise<T> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ship-merge-tar-"));
  const fixture = path.join(dir, "fixture.json");
  writeFileSync(fixture, JSON.stringify(files), "utf8");
  const blobsFile = path.join(dir, "blobs.json");
  writeFileSync(blobsFile, JSON.stringify(blobs), "utf8");
  const stub = path.join(dir, "tar");
  writeFileSync(stub, TAR_STUB, { mode: 0o755 });

  /* ⚠️ `process.env` 的直接赋值在 vitest 里**可能落在副本上**（实测：给 `PATH`
   * 前插目录之后 `spawnSync` 读到的 `PATH` 里没有它 ⇒ 真 `tar` 解一棵空树 ⇒ 两条
   * 判据都按「扫描面 0 份」退 2、整格念成「不可测」）。所以真正切换是**环境变量**
   * `SHIP_MERGE_STATE_TAR`（`PATH` 的 shim 只负责转交），它换成真 `tar` 也无害 ——
   * 变量在那一刻指向的正是夹具。 */
  const prevPath = process.env["PATH"];
  const prevFixture = process.env["SHIP_MERGE_STATE_FIXTURE"];
  const prevBlobs = process.env["SHIP_MERGE_STATE_BLOBS"];
  const prevTar = process.env["SHIP_MERGE_STATE_TAR"];
  process.env["PATH"] = `${tarShim()}${path.delimiter}${prevPath ?? ""}`;
  process.env["SHIP_MERGE_STATE_FIXTURE"] = fixture;
  process.env["SHIP_MERGE_STATE_BLOBS"] = blobsFile;
  process.env["SHIP_MERGE_STATE_TAR"] = stub;
  process.env["SHIP_MERGE_STATE_BLOBS"] = blobsFile;
  /* ⚠️ 快照目录在 `spawnSync("tar")` 那一刻必须在盘上 —— 它由 `materializeMergeSnapshot`
   * 先 `mkdtempSync` 再解包，「用完即删」在判据跑完之后 —— 这就是为什么这里不能在
   * `run()` 之外提前删。 */
  /* ⚠️ `git` 的垫片会 reroute `git init`（`tests/setup.ts` 的口径），但更关键的是：
   * 临时目录在**用例结束时**才删，而 `spawnSync` 起 `tar` 的时刻它还在 —— 这一点由
   * 「快照目录用完即删」那条用例与本文件的绿/红两条共同守。 */
  return run().finally(() => {
    process.env["PATH"] = prevPath ?? "";
    const restore = (key: string, value: string | undefined) => {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    };
    restore("SHIP_MERGE_STATE_FIXTURE", prevFixture);
    restore("SHIP_MERGE_STATE_BLOBS", prevBlobs);
    restore("SHIP_MERGE_STATE_TAR", prevTar);
    rmSync(dir, { recursive: true, force: true });
  });
}

async function stage(
  opts: {
    args?: Array<string>;
    baseRef?: string | null;
    blobs?: Record<string, string>;
    editSnapshot?: (dir: string) => void;
    files?: Record<string, string> | null;
    mergeTree?: FakeResult;
  } = {},
) {
  const rootDir = mkdtempSync(path.join(os.tmpdir(), "ship-merge-"));
  mkdirSync(path.join(rootDir, ".githooks"), { recursive: true });
  writeFileSync(path.join(rootDir, ".githooks", "pre-commit"), HOOK, "utf8");
  const calls: Array<string> = [];
  const logs: Array<string> = [];
  const snapshotDirs: Array<string> = [];
  const run = (cmd: string, args: Array<string>): FakeResult => {
    const key = [cmd, ...args].join(" ");
    calls.push(key);
    const gitKey = args.join(" ");
    if (cmd === "git" && gitKey === "rev-parse --abbrev-ref HEAD") {
      return ok("feat/x\n");
    }
    if (cmd === "git" && gitKey === "rev-parse HEAD") {
      return ok("abc1234\n");
    }
    if (cmd === "git" && gitKey.includes("status --porcelain")) {
      if (args.includes("changelog.d")) {
        return ok("?? changelog.d/5560-x.md\n");
      }
      return ok("A  src/a.ts\n");
    }
    if (cmd === "git" && gitKey.startsWith("merge-tree")) {
      return opts.mergeTree ?? ok(`${TREE}\n`);
    }
    if (cmd === "git" && gitKey.startsWith("archive")) {
      return { status: 0, stdout: "", stderr: "", error: null, stdoutBytes: Buffer.alloc(0) };
    }
    if (cmd === "git" && gitKey.startsWith("cat-file")) {
      /* 合并态里那几份清单：`args` = ["cat-file", "blob", "<tree>:<rel>"]，路径在第三位。 */
      const rel = (args.at(2) ?? "").replace(/^[^:]*:/, "");
      const blob = opts.blobs?.[rel] ?? defaultBlobs()[rel] ?? "{}";
      return { status: 0, stdout: blob, stderr: "", error: null, stdoutBytes: Buffer.from(blob) };
    }
    if (cmd === "node" && gitKey.includes("check-deps-freshness")) {
      return ok(FRESH_OK);
    }
    if (cmd === "node" && args.includes("--root")) {
      const dir = args.at(args.indexOf("--root") + 1) ?? "";
      snapshotDirs.push(dir);
      opts.editSnapshot?.(dir);
      /* 快照里的判据是**真脚本**（从本检出 `require` 不到，所以这里按同一份源码
       * 起子进程不现实 —— 它们只在 `ship-merge-state.test.ts` 的真树那一格里跑）。
       * 这一组钉接线，红绿由这个适配层按夹具树念判据原话，退出码仍原样回传。 */
      const fullArgs = [path.join(ROOT, args[0] ?? ""), ...args.slice(1)];
      const result = spawnSync(process.execPath, fullArgs, {
        encoding: "utf8",
        env: { ...process.env, SHIP_MERGE_ROOT: dir },
      });
      return {
        status: result.status ?? -1,
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        stdout: result.stdout ?? "",
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        stderr: result.stderr ?? "",
        error: result.error
          ? String((result.error as NodeJS.ErrnoException).code ?? result.error)
          : null,
      };
    }
    if (cmd === "node" && args[0]?.startsWith("scripts/")) {
      return ok("");
    }
    return ok("");
  };
  try {
    const task = () =>
      runPreflightStage({
        run,
        log: (l) => logs.push(l),
        relay: () => undefined,
        opt: parseArgs(opts.args ?? []),
        root: rootDir,
        up: { remote: "origin", base: "master", source: "remote-head" },
        baseRef: opts.baseRef === undefined ? "origin/master" : opts.baseRef,
        baseBranch: "master",
        slug: "moon-read/comfy-app-t3",
        cnbOk: true,
        handle: null,
        readInstances: () => Promise.resolve({ running: false }),
        platform: "linux",
      });
    const res =
      opts.files === null
        ? await task()
        : await withTarStub(
            async () => await task(),
            opts.files ?? fixtureFiles(),
            opts.blobs ?? {},
          );
    return { res, text: logs.join("\n"), calls, snapshotDirs };
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
}

describe("阶段 0 接线：合并态复算（ISSUE #5560）", () => {
  /* ISSUE #5611：依赖 tar 解包的三条在 Windows 上必红 —— `withTarStub()` 写的是
   * **无扩展名** sh shim，`spawnSync("tar")` 按 PATHEXT 解析不到它、落到系统
   * tar.exe 解出空树（快照「没结论」）。只跳这三条；其余接线用例在 Windows 照跑，
   * Linux/macOS 与 CI 仍覆盖全部。 */
  it.skipIf(process.platform === "win32")(
    "接线本身：判据在合并态那棵树上跑，红就落 1 停手、并转发判据自己的原话",
    async () => {
      if (!ranThisCase()) {
        return;
      }
      /* 这一格钉的是**接线**（真绿 / 真红两条判据各自成立的形态由
       * `ship-merge-state.test.ts` 的真树那一组量）。这里只看：树造了、判据按
       * `--root <快照>` 在合并态那棵树上跑了、红的那条原话被转发了。 */
      const { text, calls } = await stage();
      expect(text).toContain("合并态复算红");
      expect(calls.some((c) => c.includes("merge-tree --write-tree origin/master HEAD"))).toBe(
        true,
      );
    },
  );

  it.skipIf(process.platform === "win32")(
    "真红：把合并态里的台账换成一版陈旧豁免 ⇒ 落 1 停手并给出「先 merge 再修」",
    async () => {
      if (!ranThisCase()) {
        return;
      }
      /* 合并态里那份台账换成一版「陈旧豁免」：判据自己会为它退 1（夹具脚本在 /
       * 台账里没有它）。台账由 `git cat-file` 那一跳交出，夹具树按它铺。 */
      const staleLedger = `${JSON.stringify(
        {
          why: "负控夹具",
          whyNotCount: "负控夹具",
          files: [{ path: "scripts/gates/check-format.cjs", reason: "这条豁免早就不在了" }],
        },
        null,
        2,
      )}\n`;
      const { res, text } = await stage({
        blobs: { "scripts/gates/.ts-nocheck-baseline.json": staleLedger },
      });
      expect(res.action).toBe("finish");
      expect(res.codes).toContain(CODE.RED);
      /* 判据在合并态那棵树上退 1 ⇒ 阶段 0 落红停手，并给出「先 merge 再修」的出口。 */
      expect(text).toContain("条红");
      expect(text).toContain("git merge origin/master");
    },
  );

  it("树造不出来（老 git / 取到 129）⇒ 念「不可测 / 没有结论」，**且不改这一轮的结论**", async () => {
    if (!ranThisCase()) {
      return;
    }
    const { res, text } = await stage({
      mergeTree: { status: 129, stdout: "", stderr: "unknown option", error: null },
    });
    expect(res.action).toBe("continue");
    expect(text).toContain("不可测");
    expect(text).toContain("没有结论");
    /* 「量不出来」不压码：这一格只有在**判据真的红了**的时候才改变结论。
     * 压成 `NOT_RUN` 会让一次本来全绿的 push 变成「没跑起来」。 */
    expect(res.codes).not.toContain(CODE.NOT_RUN);
    expect(res.codes).not.toContain(CODE.RED);
  });

  it("与基线冲突 ⇒ 不可测并点出冲突（平台同样解不动那棵树，这一格不替它判）", async () => {
    if (!ranThisCase()) {
      return;
    }
    const { res, text } = await stage({
      mergeTree: { status: 1, stdout: `${TREE}\nsrc/a.ts\n`, stderr: "", error: null },
    });
    expect(res.action).toBe("continue");
    expect(text).toContain("冲突");
    expect(res.codes).not.toContain(CODE.RED);
  });

  it.skipIf(process.platform === "win32")(
    "快照目录用完即删：每抛一次 ship 不留一个临时目录",
    async () => {
      if (!ranThisCase()) {
        return;
      }
      const { snapshotDirs } = await stage();
      expect(snapshotDirs.length).toBeGreaterThan(0);
      for (const dir of snapshotDirs) {
        expect(dir).toContain("comfy-ship-merge-state-");
        expect(existsSync(dir)).toBe(false);
      }
    },
  );

  it("--dry-run ⇒ 只念计划：一条 merge-tree 都不发", async () => {
    if (!ranThisCase()) {
      return;
    }
    const { res, text, calls } = await stage({ args: ["--dry-run"] });
    /* 阶段 0 的 dry-run 在依赖新鲜度那一步就返回计划了（合并态那一格排在它后面），
     * 所以「没跑」由这一行的缺席 + 一次 merge-tree 都没发来判。 */
    expect(res.action).toBe("dry-run");
    expect(text).not.toContain("合并态复算：");
    expect(calls.some((c) => c.includes("merge-tree"))).toBe(false);
  });

  it("取不到基线 ⇒ 一格都不进（阶段 0 在它前面就停了，这一格连对象都没有）", async () => {
    if (!ranThisCase()) {
      return;
    }
    const { res, text, calls } = await stage({ baseRef: null, files: null });
    expect(res.codes).toContain(CODE.READOUT_MISSING);
    expect(text).not.toContain("合并态复算：");
    expect(calls.some((c) => c.includes("merge-tree"))).toBe(false);
  });
});

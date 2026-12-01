/**
 * 「垫片名字 → 包真身的 JS 入口」两份实现的**对拍**（ISSUE #5535）。
 *
 * 同一件事在本仓有两侧读者：
 *   · `scripts/lib/package-bin-entry.mjs` —— `.mjs` 侧的唯一出处（`ci-run-tool.mjs` /
 *     typedoc / storybook / vitest 那批调用方都在用它）；
 *   · `src/lib/process/pnpm-resolve.ts` —— TS 侧（`resolveCommandInvocation` 的
 *     `mjsBinRoot` 那一跳，`.mjs` 调用方经 `executable-resolve.ts` 拿到的就是它）。
 *
 * 为什么不是「TS 侧 import 那边」而是抄一份：跨宿主叶子链只允许**单方向**
 * （`.mjs → src/lib/process/executable-resolve.ts`，见该文件头的叶子性说明），
 * 反向 import 会让那条链多一个节点。
 *
 * 抄一份的代价就是这条对拍：同一个夹具树交给两边，结论必须逐条相同。谁先漂谁当场红
 * —— 这比两份各自绿、换台机器才发现差一格要便宜得多。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { resolveBinEntryByName } from "../scripts/lib/package-bin-entry.mjs";
import { binEntryOf } from "../src/lib/process/pnpm-resolve.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bin-entry-parity-"));
let seq = 0;

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** @param {string} file @param {string} content */
function write(file: string, content: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

/** 一棵检出树：`<root>/node_modules/.bin/<名字>(|.cmd|.ps1)` + 它指向的包真身。 */
function makeTree(spec: { shim: "declared" | "cmd-only" | "sh-only" | "none" }) {
  const root = path.join(tmp, `case-${seq++}`);
  const binDir = path.join(root, "node_modules", ".bin");
  const entry = path.join(root, "node_modules", "@scope", "pkg", "bin", "cli.js");
  write(entry, 'process.stdout.write("ok");\n');
  fs.mkdirSync(binDir, { recursive: true });
  if (spec.shim === "declared") {
    write(
      path.join(binDir, "tool"),
      `#!/bin/sh\n# cmd-shim-target=${entry}\nexec node "$basedir/../@scope/pkg/bin/cli.js" "$@"\n`,
    );
  } else if (spec.shim === "cmd-only") {
    write(
      path.join(binDir, "tool.cmd"),
      '@ECHO off\r\n"%~dp0\\node.exe" "%~dp0\\..\\@scope\\pkg\\bin\\cli.js" %*\r\n',
    );
  } else if (spec.shim === "sh-only") {
    write(
      path.join(binDir, "tool"),
      '#!/bin/sh\nbasedir=$(dirname "$0")\nexec node "$basedir/../@scope/pkg/bin/cli.js" "$@"\n',
    );
  }
  return { root, entry, binDir };
}

/**
 * 两侧的入口签名：一个收 `(root)`、一个收 `(name, root)`；值都是「绝对路径或 null」。
 * 路径逐字比 —— 两侧都用 `path.resolve` 拼，差异只可能是判据差异。
 */
function bothTrees(name: string, root: string) {
  return {
    mjs: resolveBinEntryByName(name, { root }),
    ts: binEntryOf(name, root),
  };
}

describe("垫片 → 入口：两侧结论必须一致", () => {
  it("垫片申报了目标：两侧都给那个入口", () => {
    const { root, entry } = makeTree({ shim: "declared" });
    const both = bothTrees("tool", root);
    expect(both.mjs).toBe(entry);
    expect(both.ts).toBe(entry);
  });

  it(".cmd 里那行 %~dp0：两侧都能抠出来", () => {
    const { root, entry } = makeTree({ shim: "cmd-only" });
    const both = bothTrees("tool", root);
    expect(both.mjs).toBe(entry);
    expect(both.ts).toBe(entry);
  });

  it("sh 里那行 $basedir：两侧都能抠出来", () => {
    const { root, entry } = makeTree({ shim: "sh-only" });
    const both = bothTrees("tool", root);
    expect(both.mjs).toBe(entry);
    expect(both.ts).toBe(entry);
  });

  it("没有垫片 / 名字不是相对说明符：两侧都给 null", () => {
    const { root } = makeTree({ shim: "none" });
    const both = bothTrees("tool", root);
    expect(both.mjs).toBeNull();
    expect(both.ts).toBeNull();
  });

  it("申报的绝对路径指向空气上（从别处搬来的 node_modules）：两侧都不认", () => {
    const { root, binDir } = makeTree({ shim: "none" });
    write(
      path.join(binDir, "tool"),
      `#!/bin/sh\n# cmd-shim-target=${path.join(root, "gone", "cli.js")}\nexit 0\n`,
    );
    const both = bothTrees("tool", root);
    expect(both.mjs).toBeNull();
    expect(both.ts).toBeNull();
  });
});

describe("TS 侧独有的一档：相对说明符（ISSUE #5535 的 run() 用法）", () => {
  it("`./scripts/step.mjs` 在检出里就交 node；不在就是 null", () => {
    const { root } = makeTree({ shim: "none" });
    const script = path.join(root, "scripts", "step.mjs");
    write(script, "process.stdout.write('ok');\n");
    expect(binEntryOf("./scripts/step.mjs", root)).toBe(script);
    expect(binEntryOf("./scripts/absent.mjs", root)).toBeNull();
  });

  it("`../x.mjs` 与绝对路径同样认（三平台写法）", () => {
    const { root } = makeTree({ shim: "none" });
    const sibling = path.join(path.dirname(root), "sibling.mjs");
    write(sibling, "process.stdout.write('ok');\n");
    expect(binEntryOf("../sibling.mjs", root)).toBe(sibling);
    expect(binEntryOf(sibling, root)).toBe(sibling);
  });
});

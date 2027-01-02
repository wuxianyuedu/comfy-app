/**
 * `pnpm doc:stale-scan` 的降噪契约：路径候选只收真路径形态、分三档、按文件聚合且带上限。
 *
 * 最后一组钉 `scanDocRows`：它是「巡检摘要」与 `pnpm doc:check` 的 `checkDocStalePaths`
 * **共用**的扫描面（候选怎么抽、怎么分档），两处各写一份扫描循环早晚分叉（§12.12）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildIndex,
  candidatesOf,
  classifyPath,
  ignoredRoots,
  isHistoricalDoc,
  pathTokenOf,
  resolvesSuffix,
  scanDocRows,
  summarize,
} from "../scripts/docs/doc-stale-scan.mjs";

describe("pathTokenOf", () => {
  it("收真路径形态，挡掉代码符号 / 数值 / 说明片段", () => {
    expect(pathTokenOf("src/lib/log/log-paths.ts")).toBe("src/lib/log/log-paths.ts");
    expect(pathTokenOf(String.raw`src\lib\log\log-paths.ts`)).toBe("src/lib/log/log-paths.ts");
    expect(pathTokenOf("./docs/README.md")).toBe("docs/README.md");
    expect(pathTokenOf("package.json")).toBe("package.json");
    expect(pathTokenOf("src/components/ui/")).toBe("src/components/ui");

    expect(pathTokenOf(".ps1")).toBeNull();
    expect(pathTokenOf("eslint/no-use-before-define（functions:false）")).toBeNull();
    expect(pathTokenOf("loadEventEnd 740.1ms / FCP 372.0ms")).toBeNull();
    expect(pathTokenOf("bg-primary/15")).toBeNull();
    expect(pathTokenOf("src/**")).toBeNull();
    expect(pathTokenOf("/api/health")).toBeNull();
    expect(pathTokenOf("~/")).toBeNull();
    expect(pathTokenOf("docs/x.md#slug")).toBeNull();
    expect(pathTokenOf("public/api/generated/...")).toBeNull();
  });

  it("candidatesOf 的 path 档只留路径 token", () => {
    expect(
      candidatesOf({
        text: "见 `docs/guides/x.md` 与 `useEffect` 和 `1 条`",
        kind: "path",
      }),
    ).toEqual(["docs/guides/x.md"]);
  });
});

describe("classifyPath", () => {
  /** @returns {{root: string, cleanup: () => void}} */
  function fixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "doc-stale-"));
    fs.mkdirSync(path.join(root, "src/components/ui"), { recursive: true });
    fs.mkdirSync(path.join(root, "scripts/gates"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/components/ui/button.tsx"), "");
    fs.writeFileSync(path.join(root, "scripts/gates/check-format.cjs"), "");
    fs.writeFileSync(
      path.join(root, "package.json"),
      JSON.stringify({ dependencies: { zod: "1", "@scope/pkg": "1" } }),
    );
    fs.writeFileSync(path.join(root, ".gitignore"), "/node_modules\n/run/\n__pycache__/\n");
    return {
      root,
      cleanup: () => {
        fs.rmSync(root, { recursive: true, force: true });
      },
    };
  }

  it("在树 / 免判 / 确定过期候选三档，单段名可解析时算在树", () => {
    const { root, cleanup } = fixture();
    try {
      const index = buildIndex(root);
      expect(ignoredRoots(root)).toContain("run");
      expect(classifyPath("src/components/ui/button.tsx", index)).toBe("ok");
      expect(classifyPath("src/components/ui", index)).toBe("ok");
      expect(classifyPath("run/launch-status.json", index)).toBe("skip");
      expect(classifyPath("package.json", index)).toBe("ok");
      expect(classifyPath("zod/lib/index.js", index)).toBe("skip");
      expect(classifyPath("@scope/pkg/dist/a.js", index)).toBe("skip");
      expect(classifyPath("manifest.json", index)).toBe("skip");
      expect(classifyPath("button.tsx", index)).toBe("ok");
      expect(classifyPath("check-format.cjs", index)).toBe("ok");
      expect(classifyPath("typescript/require-await", index)).toBe("skip");
      expect(classifyPath("src/components/studio/gone.tsx", index)).toBe("stale");
      expect(classifyPath("scripts/gates/nope.cjs", index)).toBe("stale");
    } finally {
      cleanup();
    }
  });

  it("无扩展名源码路径可解析到真实文件时归 ok", () => {
    const { root, cleanup } = fixture();
    try {
      const index = buildIndex(root);
      expect(classifyPath("scripts/gates/check-format", index)).toBe("ok");
      expect(classifyPath("src/components/ui/button", index)).toBe("ok");
      expect(resolvesSuffix("ui/button", index)).toBe(true);
      expect(classifyPath("ui/button", index)).toBe("ok");
      expect(classifyPath("components/ui/button", index)).toBe("ok");
    } finally {
      cleanup();
    }
  });

  it("RPC 方法名、历史叙述、生成物语境与未知顶层归免判", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "doc-stale-"));
    fs.mkdirSync(path.join(root, "tools"), { recursive: true });
    fs.mkdirSync(path.join(root, "resources/templates"), { recursive: true });
    fs.mkdirSync(path.join(root, "scripts/gates"), { recursive: true });
    fs.writeFileSync(path.join(root, "tools/.keep"), "");
    fs.writeFileSync(path.join(root, "resources/templates/.keep"), "");
    fs.writeFileSync(path.join(root, "scripts/gates/check-format.cjs"), "");
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: {} }));
    fs.writeFileSync(path.join(root, ".gitignore"), "__pycache__/\n");
    try {
      const index = buildIndex(root);
      expect(classifyPath("tools/list", index)).toBe("skip");
      expect(classifyPath("resources/templates/list", index)).toBe("skip");
      expect(
        classifyPath(
          "scripts/executor-host.runtime.mjs",
          index,
          "构建产物根目录里的生成件（esbuild 输出）",
        ),
      ).toBe("skip");
      expect(classifyPath("src/sentry.edge.config.ts", index, "已随「无 Edge 消费者」删除")).toBe(
        "skip",
      );
      expect(classifyPath("scripts/gates/nope.cjs", index, "这是普通引用")).toBe("stale");
      expect(classifyPath("ui/unknown", index)).toBe("skip");
      expect(classifyPath("scripts/__pycache__", index)).toBe("skip");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("已撤掉/已不在树上/生成物路径与小节语境归免判", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "doc-stale-"));
    fs.mkdirSync(path.join(root, "src/lib"), { recursive: true });
    fs.mkdirSync(path.join(root, "scripts/build"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/lib/keep.ts"), "");
    fs.writeFileSync(path.join(root, "scripts/build/build-executor-host.mjs"), "");
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: {} }));
    fs.writeFileSync(path.join(root, ".gitignore"), "");
    try {
      const index = buildIndex(root);
      expect(
        classifyPath(
          "scripts/pixel-run.mjs",
          index,
          "视觉回归：这一档已撤掉（像素基线不再进仓库）\n> `e2e/visual/**`、`scripts/pixel-run.mjs` 全部删除。",
        ),
      ).toBe("skip");
      expect(
        classifyPath(
          "src/trpc/server.ts",
          index,
          "那条死链路当场被删，`src/trpc/server.ts` 已不在树上",
        ),
      ).toBe("skip");
      expect(
        classifyPath(
          "scripts/executor-host.runtime.mjs",
          index,
          "`scripts/executor-host.runtime.mjs` 在不在——在就用预编译件，不在（dev 检出）就装 tsx",
        ),
      ).toBe("skip");
      expect(
        isHistoricalDoc("docs/superpowers/specs/2026-09-26-p3-phase2-executor-host-design.md"),
      ).toBe(true);
      expect(isHistoricalDoc("docs/guides/PRODUCTION-GAPS.md")).toBe(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("glob 与 .git 路径按模式归免判", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "doc-stale-"));
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/a.ts"), "");
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: {} }));
    fs.writeFileSync(path.join(root, ".gitignore"), "");
    try {
      const index = buildIndex(root);
      expect(classifyPath("src/features/**", index)).toBe("skip");
      expect(classifyPath(".git/config", index)).toBe("skip");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("命令行说明文字不抽成 pnpm 命令候选", () => {
    expect(
      candidatesOf({ text: "冷启 pnpm shim，Windows 上 corepack shim", kind: "command" }),
    ).toEqual([]);
    expect(
      candidatesOf({ text: "报 `Failed to switch pnpm to ... ENOENT`", kind: "command" }),
    ).toEqual([]);
    expect(
      candidatesOf({ text: "`MSYS_NO_PATHCONV=1 pnpm screenshot /settings`", kind: "command" }),
    ).toEqual(["screenshot"]);
  });
});

describe("summarize", () => {
  it("按文件聚合、同类合并、max 是条目上限", () => {
    const rows = [
      { file: "a.md", line: 1, token: "src/x.ts", verdict: "stale" },
      { file: "a.md", line: 4, token: "src/x.ts", verdict: "stale" },
      { file: "a.md", line: 9, token: "src/y.ts", verdict: "stale" },
      { file: "b.md", line: 2, token: "src/y.ts", verdict: "stale" },
      { file: "a.md", line: 3, token: "run/x.json", verdict: "pending" },
      { file: "a.md", line: 8, token: "run/y.json", verdict: "pending" },
      { file: "c.md", line: 5, token: "src/components/ui", verdict: "ok" },
      { file: "b.md", line: 4, token: "console.log", verdict: "skip" },
    ];
    const full = summarize(rows, { max: 10 });
    expect(full.counts).toEqual({ ok: 1, skip: 1, pending: 2, stale: 4 });
    expect(full.stale.map((g) => g.file)).toEqual(["a.md", "b.md"]);
    expect(full.stale[0]?.tokens[0]).toMatchObject({ token: "src/x.ts", count: 2, lines: [1, 4] });
    expect(full.pending).toEqual([{ file: "a.md", tokens: 2, count: 2 }]);
    expect(full.left).toEqual({ stale: 0, pending: 0 });

    const capped = summarize(rows, { max: 1 });
    expect(capped.stale).toHaveLength(1);
    expect(capped.stale[0]?.tokens.map((t) => t.token)).toEqual(["src/x.ts"]);
    expect(capped.left.stale).toBe(2);
    expect(capped.pending).toHaveLength(1);
    expect(capped.left.pending).toBe(0);
  });
});

describe("scanDocRows（巡检与 doc:check 硬门槛共用一份分档）", () => {
  /** @returns {{root: string, cleanup: () => void}} */
  function fixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "doc-stale-rows-"));
    fs.mkdirSync(path.join(root, "src/lib"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/lib/keep.ts"), "");
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: {} }));
    fs.writeFileSync(path.join(root, ".gitignore"), "");
    return {
      root,
      cleanup: () => {
        fs.rmSync(root, { recursive: true, force: true });
      },
    };
  }

  it("在树 / 免判 / 确定过期三档逐候选给出，行号与语境取自文档本身", () => {
    const { root, cleanup } = fixture();
    try {
      const index = buildIndex(root);
      const rows = scanDocRows(
        [
          {
            rel: "docs/x.md",
            text: [
              "# 标题",
              "",
              "落点 `src/lib/keep.ts`（在树）与 `src/lib/gone.ts`（查不到）。",
              "",
              "`scripts/removed.mjs` 已删除，那句是历史叙述。",
            ].join("\n"),
          },
        ],
        { kind: "path", index },
      );
      expect(rows.map((r) => `${r.line}:${r.token}:${r.verdict}`)).toEqual([
        "3:src/lib/keep.ts:ok",
        "3:src/lib/gone.ts:stale",
        "5:scripts/removed.mjs:skip",
      ]);
      expect(rows[1]?.file).toBe("docs/x.md");
      expect(rows[1]?.context).toContain("查不到");
    } finally {
      cleanup();
    }
  });

  it("历史归档文档里的过期路径归免判（`docs/superpowers/**` 是设计归档）", () => {
    const { root, cleanup } = fixture();
    try {
      const index = buildIndex(root);
      const rows = scanDocRows(
        [{ rel: "docs/superpowers/specs/2026-01-01-x.md", text: "落点 `src/lib/gone.ts`。" }],
        { kind: "path", index },
      );
      expect(rows[0]?.verdict).toBe("skip");
    } finally {
      cleanup();
    }
  });

  it("command 档只把真命令语境的未知脚本记为确定过期", () => {
    const rows = scanDocRows(
      [{ rel: "docs/x.md", text: "跑 `pnpm logs` 与说明文字里的 pnpm shim。" }],
      { kind: "command", scripts: new Set(["logs"]) },
    );
    expect(rows.map((r) => r.verdict)).toEqual(["ok"]);
  });
});

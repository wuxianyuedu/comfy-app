#!/usr/bin/env node
/**
 * shell-gate-rust-lint.mjs —— 壳门禁的 Rust 静态面（ISSUE #5422）。
 *
 * 为什么单独一份文件：`shell-gate.mjs` 受 `check-infra-file-size.cjs` 的 900 行硬闸
 * 约束，而「怎么找 cargo」已经按同一理由拆成 `shell-gate-cargo.mjs`。这里只放
 * 「找到 cargo 之后跑什么」：`cargo fmt --check` 与 `cargo clippy`，以及 clippy
 * 输出的警告条数解析；判决顺序（先 fmt、后 clippy、失败即停）仍在
 * `shell-gate.mjs` 的 `runCargoTest` 里，不在这里另立一套。
 *
 * 口径（两条，都是 ISSUE #5422 的现场）：
 *
 *   · `cargo fmt --check` 是**硬闸**：落地前 Rust 侧从未格式化过（7 个文件、245 处
 *     diff），这一次全量 `cargo fmt` 之后它才有意义 —— 格式漂移不再靠人看。
 *   · `cargo clippy --all-targets --locked -- -D warnings` 是**硬闸**：23 条警告已在
 *     ISSUE #5453 清零。本地形态档默认不跑 clippy（冷编译约 5 分钟），要跑设
 *     `COMFY_SHELL_CLIPPY=1`；deferred 那行会被念出来（降档必须被读出来）。
 *
 * 触发面不在这里：只有 `src-tauri/src/*.rs` 有改动时 `shell-gate.mjs` 才会调过来；
 * clippy 冷编译约 5 分钟，所以本地形态档默认不跑 clippy（平台 PR 的 Rust 格跑），
 * 本地要跑设 `COMFY_SHELL_CLIPPY=1`（见 `runCargoTest` 的 deferred 分支）。
 */
import path from "node:path";

import { abortedAdvice, runGateStep } from "../launcher-core/shell.mjs";

/** 壳 crate 的子目录（`Cargo.toml` 所在处，仓根没有 workspace）。 */
const SRC_TAURI = "src-tauri";

/**
 * 从 clippy 输出里取警告条数。
 *
 * 优先读 `generated N warnings`（lib 与 lib test 各有一行，取最大 —— lib test 那份
 * 是重复计数）；读不到再退回数 `^warning: ` 行。只做读数，不参与判定。
 *
 * @param {string} output
 * @returns {number}
 */
export function countClippyWarnings(output) {
  /** @type {number[]} */
  const generated = [];
  for (const matched of output.matchAll(/generated (?<count>\d+) warnings/g)) {
    const value = Number(matched.groups?.["count"]);
    if (Number.isFinite(value)) {
      generated.push(value);
    }
  }
  if (generated.length > 0) {
    return Math.max(...generated);
  }
  return (output.match(/^warning: /gm) ?? []).length;
}

/**
 * 跑 `cargo fmt --check`（硬闸）。
 *
 * @param {{cargo: string, root: string, timeoutMs?: number}} input
 * @returns {{code: number, aborted: boolean, advice?: string | undefined}}
 */
export function runRustFmt({ cargo, root, timeoutMs = 120_000 }) {
  const result = runGateStep(cargo, ["fmt", "--check"], {
    cwd: path.join(root, SRC_TAURI),
    stdio: "pipe",
    timeoutMs,
  });
  if (result.outcome === "aborted") {
    return {
      code: 2,
      aborted: true,
      advice: abortedAdvice({
        label: "cargo fmt --check",
        timeoutMs: result.timeoutMs,
        signal: result.signal,
        errorCode: result.errorCode,
      }),
    };
  }
  return { code: result.status ?? 1, aborted: false };
}

/**
 * 跑 `cargo clippy --all-targets --locked`。
 *
 * `denyWarnings` 为 true 时追加 `-- -D warnings`（`runRustLint` 总是打开它：
 * 警告即失败是这一格的默认硬闸形态）。
 *
 * @param {{cargo: string, root: string, denyWarnings: boolean, timeoutMs?: number}} input
 * @returns {{code: number, aborted: boolean, warnings: number, advice?: string | undefined}}
 */
export function runRustClippy({ cargo, root, denyWarnings, timeoutMs = 900_000 }) {
  /** @type {string[]} */
  const args = ["clippy", "--all-targets", "--locked"];
  if (denyWarnings) {
    args.push("--", "-D", "warnings");
  }
  const result = runGateStep(cargo, args, {
    cwd: path.join(root, SRC_TAURI),
    stdio: "pipe",
    timeoutMs,
  });
  const warnings = countClippyWarnings(`${result.stdout}${result.stderr}`);
  if (result.outcome === "aborted") {
    return {
      code: 2,
      aborted: true,
      warnings,
      advice: abortedAdvice({
        label: "cargo clippy",
        timeoutMs: result.timeoutMs,
        signal: result.signal,
        errorCode: result.errorCode,
      }),
    };
  }
  return { code: result.status ?? 1, aborted: false, warnings };
}

/**
 * 跑 Rust 静态面：`fmt`（硬闸）→ `clippy`（平台档 / 本地 deferred）。
 *
 * 判决顺序与降档口径都在这一处：`mode === "base"`（平台 PR）或
 * `COMFY_SHELL_CLIPPY=1` 才跑 clippy；否则返回 `clippy: "deferred"`，由调用方
 * 的日志把它念出来（降档必须被读出来）。
 *
 * @param {{cargo: string, root: string, mode: "staged" | "base",
 *   env?: Record<string, string | undefined>,
 *   fmtRunner?: typeof runRustFmt, clippyRunner?: typeof runRustClippy}} input
 *   `fmtRunner` / `clippyRunner` 可注入 —— 用例据此判档位与归因，不碰真 cargo。
 * @returns {{code: number, phase?: "fmt" | "clippy" | undefined, warnings?: number | undefined,
 *   advice?: string | undefined,
 *   lint?: {fmt: "ok", clippy: "ok" | "warned" | "deferred", warnings?: number | undefined} | undefined}}
 */
export function runRustLint({
  cargo,
  root,
  mode,
  env = process.env,
  fmtRunner = runRustFmt,
  clippyRunner = runRustClippy,
}) {
  const fmt = fmtRunner({ cargo, root });
  if (fmt.aborted) {
    return { code: fmt.code, phase: "fmt", advice: fmt.advice };
  }
  if (fmt.code !== 0) {
    return { code: fmt.code, phase: "fmt" };
  }
  if (mode !== "base" && env["COMFY_SHELL_CLIPPY"] !== "1") {
    return { code: 0, lint: { fmt: "ok", clippy: "deferred" } };
  }
  const clippy = clippyRunner({
    cargo,
    root,
    denyWarnings: true,
  });
  if (clippy.aborted || clippy.code !== 0) {
    return {
      code: clippy.code,
      phase: "clippy",
      warnings: clippy.warnings,
      advice: clippy.advice,
    };
  }
  return {
    code: 0,
    lint: {
      fmt: "ok",
      clippy: clippy.warnings > 0 ? "warned" : "ok",
      warnings: clippy.warnings,
    },
  };
}

/**
 * 把 `runRustLint` 的 `lint` 结果折成两步（`runGate` 的 `steps` 用）。
 * @param {{fmt: "ok", clippy: "ok" | "warned" | "deferred", warnings?: number | undefined}} lint
 * @returns {Array<{kind: "rustfmt", state: "ok"} | {kind: "clippy", state: "ok" | "warned" | "deferred", warnings?: number | undefined}>}
 */
export function rustLintSteps(lint) {
  return [
    { kind: "rustfmt", state: lint.fmt },
    { kind: "clippy", state: lint.clippy, warnings: lint.warnings },
  ];
}

/**
 * 静态面失败的归因句（fmt / clippy）；不是静态面的失败返回 `null`
 * （调用方回落到 `cargo test` 那一句）。
 * @param {{phase?: "fmt" | "clippy" | undefined}} step
 * @returns {string | null}
 */
export function rustLintFailureDetail(step) {
  if (step.phase === "fmt") {
    return (
      "cargo fmt --check 失败 —— Rust 侧有文件没过 rustfmt；先 `cd src-tauri && cargo fmt`" +
      "（首次需 `rustup component add rustfmt`）"
    );
  }
  if (step.phase === "clippy") {
    return (
      "cargo clippy 失败 —— 先修 lint 再提" +
      "（本地复跑：`cd src-tauri && cargo clippy --all-targets --locked`）"
    );
  }
  return null;
}

/**
 * 渲染静态面走过的格（rustfmt / clippy）。`warned` 是异常形态：`-D warnings`
 * 已是默认，clippy 退出 0 却报告警告说明 `--cap-lints` / 输出解析出了偏差。
 * @param {{kind: "rustfmt" | "clippy", state: string, warnings?: number | undefined}} step
 * @returns {{to: "out" | "err", text: string}}
 */
export function rustLintLine(step) {
  if (step.kind === "rustfmt") {
    return { to: "out", text: "  [ok] cargo fmt --check" };
  }
  if (step.state === "ok") {
    return { to: "out", text: "  [ok] cargo clippy" };
  }
  if (step.state === "warned") {
    return {
      to: "out",
      text: `  · cargo clippy：${step.warnings ?? 0} 条警告但退出 0（异常形态：检查 --cap-lints / 输出解析；-D warnings 已是默认）`,
    };
  }
  return {
    to: "out",
    text:
      "  · 跳过 cargo clippy（本地形态档：冷编译约 5 分钟，平台 PR 的 Rust 格跑；" +
      "本地要跑设 COMFY_SHELL_CLIPPY=1）",
  };
}

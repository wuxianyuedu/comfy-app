#!/usr/bin/env node
/**
 * ci-heavy-gates-output.mjs —— 重档门禁的输出收口与注册表自证。
 *
 * 从 `ci-heavy-gates.mjs` 拆出：主文件保留重档计划/执行入口，本文件承载
 * 结论压缩、失败输出裁剪与注册表漂移自证。纯函数/零副作用。
 */
import { HEAVY_GATES } from "./ci-heavy-gates-parts.mjs";

/* 红步输出**不截断**（ISSUE 见 R5 证据行被省略区吞掉的现场）：判据的违规明细
 * 可能落在输出中段（如 `H1 逻辑模块反引` / `断链 import 的 · <文件>:<行> → "<spec>"`），
 * 按头 5 + 尾 15 裁会把真凶吞进省略区，让评论只剩「判据红：…（退出码 1 · N 行输出）」。
 * 判据输出通常几十到几百行，GA job 日志与 CNB 附件都装得下，完整给出去最稳。 */

/** 绿步引用判据自己的话时留多少字（一行判决要读得下去）。 */
const CONCLUSION_MAX = 90;

/**
 * 把判据的结论句压成一行里读得完的长度。
 *
 * @param {string | null | undefined} line
 * @returns {string}
 */
export function compact(line) {
  const s = String(line ?? "").trim();
  if (s.length <= CONCLUSION_MAX) {
    return s;
  }
  return `${s.slice(0, CONCLUSION_MAX)}…（又 ${s.length - CONCLUSION_MAX} 字）`;
}

/**
 * 判据输出的**最后一行非空行** —— 也就是它自己那句结论。
 *
 * 判据的结论都在末尾（这是本仓所有 `check-*.cjs` 的既成写法，也是红步取尾部
 * 那一半的同一口径）。整段没有内容时回空串，由调用方决定拿什么兜。
 *
 * @param {string | undefined} output
 * @returns {string}
 */
export function lastLine(output) {
  return (
    String(output ?? "")
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter((line) => line.trim() !== "")
      .pop()
      ?.trim() ?? ""
  );
}

/**
 * 红步输出**完整给出**（不再按头/尾裁掉中间）：违规证据行可能在输出任意位置，
 * 只留首尾会把真凶吞进省略区。保留 `{lines, total, omitted}` 形状兼容调用方，
 * `omitted` 恒 0 ⇒ `ci-heavy-gates.mjs` 不再念「中间省略 N 行」。
 *
 * @param {string | undefined} output
 * @returns {{lines: string[], total: number, omitted: number}}
 */
export function clipOutput(output) {
  const all = String(output ?? "")
    .trim()
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "");
  return { lines: all, total: all.length, omitted: 0 };
}

/**
 * **自证**：条目表里每一条，这一格都真会跑它吗？
 *
 * 判据只有一件事：**条目的 `argv` 逐字出现在钩子的 `run` 步骤行里**。
 * 这一格跑的就是钩子的步骤（`runHeavyGates()` 读的是同一份注册表），所以
 * 「表里有、钩子里没有」= 「表上说它跑、实际没人跑」—— 那正是 2026-10-20 让
 * 4 条判据**整整两天没有执行者**、而两张登记表互核却全绿的那个形态。
 *
 * 反方向也判：**钩子里带自动修旗标（`--autofix`）的步骤**必须在表里 ——
 * 「哪一档会自己改工作区」只有一处出处（`scripts/ci/ci-autofix-duties.mjs` 的登记表），
 * 而那一档的读数来自这一格的成员表。
 *
 * @param {{label: string, argv: readonly string[]}[]} hookSteps 钩子的步骤行
 * @returns {string[]} 逐条不一致（人读的话术）；空数组 = 自证通过
 */
export function heavyGateRegistryProblems(hookSteps) {
  /** @type {string[]} */
  const problems = [];
  const stepArgvs = new Set(hookSteps.map((s) => s.argv.join(" ")));
  for (const gate of HEAVY_GATES) {
    const argv = gate.argv.join(" ");
    if (stepArgvs.has(argv)) {
      continue;
    }
    problems.push(
      `条目表里的「${gate.name}」（${argv}）在钩子的步骤行里找不到同一条命令 —— ` +
        "这一格跑的就是钩子的步骤，表上有而钩子里没有 = 这一格**不会跑它**，那条判据就此没有执行者。" +
        "要么把这一步加回 `.githooks/pre-commit` 的 `run` 步骤行（执行面在那里），" +
        "要么把它从表里删掉并给它自己的 stage",
    );
  }
  const tableArgvs = new Set(HEAVY_GATES.map((g) => g.argv.join(" ")));
  for (const step of hookSteps) {
    const argv = step.argv.join(" ");
    if (!argv.includes("--autofix")) {
      continue;
    }
    if (tableArgvs.has(argv)) {
      continue;
    }
    problems.push(
      `钩子里的「${step.label}」带着自动修旗标，却不在条目表里 —— ` +
        "「哪一档会自己改工作区」必须只有一处出处（scripts/ci/ci-autofix-duties.mjs 的登记表）",
    );
  }
  return problems;
}

/**
 * 入口：跑 + 打 + 定退出码。
 *
 * 三态退出码与 `premerge-check.mjs` / `base-check.mjs` **逐字同口径**：
 *   `0` = 全绿；`1` = 有档红了；`2` = 有档**没跑起来**（`runGate` 的 127 哨兵）。
 * 「没跑起来」与「跑了且红」必须在退出码上分开，否则前者会被读成后者。
 *
 * @param {{cwd?: string, argv?: string[], log?: (line: string) => void, env?: Record<string, string | undefined>, changedFiles?: {files: readonly string[]} | null}} [io]
 *   `changedFiles` 不给 ⇒ 自己按环境算（`resolveChangedFiles()`）；给 `null` ⇒
 *   **不收窄**（全部照跑）。给一份清单 ⇒ 按那份清单判面。
 * @returns {number}
 */

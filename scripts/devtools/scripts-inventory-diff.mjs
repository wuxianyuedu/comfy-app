/**
 * scripts-inventory-diff.mjs —— `scripts-inventory.mjs --check` 的本次 diff 贡献读数。
 *
 * 只回答一件事：相对比较基线（默认 `origin/master`，可用 `COMFY_INVENTORY_BASE` 指定），
 * 本次改动给 `scripts/` 新增 / 修改 / 删除了几份文件、行数净变化多少、其中 gates 新增几份。
 * 行数口径与盘点 `linesOf` 一致（`split(/\r?\n/).length`，含末尾空段），所以 `netLines`
 * 与 `scriptLines` 的实测变化逐字对齐。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { gitText } from "../lib/git.mjs";

/** @typedef {{ref: string, sha: string}} DiffBase */
/** @typedef {{filesAdded: number, filesModified: number, filesDeleted: number, linesAdded: number, linesDeleted: number, netLines: number, gatesAdded: number, addedPaths: Array<string>}} DiffContribution */

/** 与 scripts-inventory 的 linesOf 同一口径：按 \r?\n 分割后的长度。
 * @param {string} text
 * @returns {number}
 */
function countTextLines(text) {
  return text.split(/\r?\n/).length;
}

/** 轻量读一条 git 文本；不可用回 null（不替代调用方的硬失败判定）。
 * @param {string} root
 * @param {string[]} args
 * @returns {string | null}
 */
function tryGit(root, args) {
  const res = gitText(["-c", "core.quotePath=false", ...args], { cwd: root });
  return res.ok ? res.out : null;
}

/** 取本次改动相对基线的比较点；显式环境变量 > origin/master > master。
 * @param {string} root
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {DiffBase | null}
 */
export function resolveDiffBase(root, env = process.env) {
  const raw = env["COMFY_INVENTORY_BASE"];
  const explicit = typeof raw === "string" ? raw.trim() : "";
  const refs = explicit === "" ? ["origin/master", "master"] : [explicit];
  for (const ref of refs) {
    const out = tryGit(root, ["merge-base", "HEAD", ref]);
    const sha = out === null ? "" : out.trim();
    if (sha !== "") {
      return { ref, sha };
    }
  }
  return null;
}

/** 相对 base 的 scripts/ diff 贡献；不可读回 null，绝不冒充「零贡献」。
 * @param {string} root
 * @param {string} base
 * @returns {DiffContribution | null}
 */
export function collectDiffContribution(root, base) {
  const rawStatus = tryGit(root, [
    "diff",
    "--name-status",
    "-z",
    "--no-renames",
    base,
    "--",
    "scripts",
  ]);
  if (rawStatus === null) {
    return null;
  }
  /** @type {DiffContribution} */
  const out = {
    filesAdded: 0,
    filesModified: 0,
    filesDeleted: 0,
    linesAdded: 0,
    linesDeleted: 0,
    netLines: 0,
    gatesAdded: 0,
    addedPaths: [],
  };
  const parts = rawStatus.split("\0");
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [code = "", rel = ""] = parts.slice(i, i + 2);
    if (code === "" || !rel.startsWith("scripts/")) {
      continue;
    }
    const kind = code.slice(0, 1);
    if (kind === "A") {
      addCurrentFile(out, root, rel);
    } else if (kind === "D") {
      out.filesDeleted += 1;
      const baseText = tryGit(root, ["show", `${base}:${rel}`]);
      if (baseText !== null) {
        const was = countTextLines(baseText);
        out.linesDeleted += was;
        out.netLines -= was;
      }
    } else {
      const baseText = tryGit(root, ["show", `${base}:${rel}`]);
      if (baseText === null) {
        continue;
      }
      let now;
      try {
        now = countTextLines(fs.readFileSync(path.join(root, rel), "utf8"));
      } catch {
        continue;
      }
      out.filesModified += 1;
      const delta = now - countTextLines(baseText);
      out.netLines += delta;
      out.linesAdded += Math.max(delta, 0);
      out.linesDeleted += Math.max(-delta, 0);
    }
  }
  const untracked = tryGit(root, [
    "-c",
    "core.quotePath=false",
    "ls-files",
    "--others",
    "--exclude-standard",
    "--",
    "scripts",
  ]);
  if (untracked !== null) {
    for (const rel of untracked.split(/\r?\n/)) {
      if (rel.startsWith("scripts/")) {
        addCurrentFile(out, root, rel);
      }
    }
  }
  out.addedPaths.sort((a, b) => a.localeCompare(b));
  return out;
}

/** 新增文件按当前行数计入，并同步 gates 新增计数。
 * @param {DiffContribution} out
 * @param {string} root
 * @param {string} rel
 */
function addCurrentFile(out, root, rel) {
  try {
    const now = countTextLines(fs.readFileSync(path.join(root, rel), "utf8"));
    out.filesAdded += 1;
    out.linesAdded += now;
    out.netLines += now;
    out.addedPaths.push(rel);
    if (rel.startsWith("scripts/gates/")) {
      out.gatesAdded += 1;
    }
  } catch {
    /* 文件读不到时不虚构贡献 */
  }
}

/** 把 diff 贡献格式化成可核对的行（超限时随红字一起打印）。
 * @param {DiffContribution} diff
 * @param {DiffBase} base
 * @returns {string[]}
 */
export function formatDiffContribution(diff, base) {
  const net = `${diff.netLines >= 0 ? "+" : ""}${diff.netLines}`;
  const lines = [
    `[scripts:inventory] 本次 diff 贡献（相对 ${base.ref} @ ${base.sha.slice(0, 7)}）：scripts/ 新增 ${diff.filesAdded} 份 / 修改 ${diff.filesModified} 份 / 删除 ${diff.filesDeleted} 份 · 行数 +${diff.linesAdded} / -${diff.linesDeleted}（净 ${net}）· gates 新增 ${diff.gatesAdded} 份`,
  ];
  if (diff.addedPaths.length > 0) {
    const shown = diff.addedPaths.slice(0, 8).join("、");
    const more = diff.addedPaths.length > 8 ? ` 等 ${diff.addedPaths.length} 份` : "";
    lines.push(`[scripts:inventory]   新增文件：${shown}${more}`);
  }
  return lines;
}

/** 本次 diff 是否真的动了 scripts/。
 * @param {DiffContribution} diff
 * @returns {boolean}
 */
export function hasDiffChanges(diff) {
  return diff.filesAdded + diff.filesModified + diff.filesDeleted > 0 || diff.netLines !== 0;
}

/** 超限时要在 stderr 补报的 diff 贡献与同批锁定提示。
 * @param {Record<string, number>} measured
 * @param {string[]} bad
 * @param {{base?: DiffBase | null, diff?: DiffContribution | null}} context
 * @returns {string[]}
 */
export function diffFailureLines(measured, bad, context) {
  const lines = [];
  if (context.diff && context.base) {
    lines.push(...formatDiffContribution(context.diff, context.base));
  } else if (context.base) {
    lines.push(`[scripts:inventory] 本次 diff 贡献：读取 diff 失败（基线 ${context.base.ref}）`);
  } else {
    lines.push(
      "[scripts:inventory] 本次 diff 贡献：取不到比较基线（可设 COMFY_INVENTORY_BASE=<ref> 指定 ref）",
    );
  }
  const hasOver = bad.some((line) => line.includes("涨过基线") || line.includes("读数不可比"));
  if (hasOver) {
    lines.push(
      `[scripts:inventory] 若本次新增 scripts 属有意：把 scripts/devtools/.scripts-inventory-baseline.json 的 max 锁定为 ${JSON.stringify(measured)} 并同批提交。`,
    );
  }
  return lines;
}

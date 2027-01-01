#!/usr/bin/env node
/**
 * d0-proof.mjs —— D0（本地形态档）一次通过凭证。
 *
 * 同一批 D0 只读判据在一次 ship 里会被重复执行（preflight / pre-commit / pre-push light）。
 * 这里把“某棵树已通过同一批 D0”的事实记成**本机凭证**，供后续入口复用：
 *
 * - `ship-preflight-d0`：对当前 index 树命中则跳过预跑；全绿后写凭证。
 * - `.githooks/pre-commit`：对当前 index 树命中则跳过 D0 组（打印“读自缓存”）。
 * - `premerge-check --light`：对当前 HEAD 树命中则跳过 D0 base 复算。
 * - `ship-local` 提交成功后：把已通过的 index 树凭证补写成 HEAD 树凭证。
 *
 * 凭证只在“同一树 + 同一 D0 命令清单 + 同一钩子/脚本内容”时命中；任何一项变化都失效。
 * 它不替代判据本身：命中时只是复用**已经跑绿过**的事实。
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { scriptArgs } from "../lib/cli.mjs";

import { runGateStep } from "../launcher-core/shell.mjs";
import { parseD0RunLines } from "../ship/ship-preflight-d0.mjs";

const PROOF_VERSION = 1;
const DEFAULT_HOOK = path.join(".githooks", "pre-commit");
const DEFAULT_PROOF = path.join(".tmp", "gates", "d0-proof.json");

/** @param {string} text */
function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

/** @param {string[]} argv */
function isLocalScriptArg(argv) {
  const a = argv[1] ?? "";
  return a.startsWith("scripts/") || a.startsWith("tools/");
}

/** @param {string} root @param {string} rel */
function readTextIfExists(root, rel) {
  try {
    return fs.readFileSync(path.join(root, rel), "utf8");
  } catch {
    return null;
  }
}

/**
 * @param {{root: string, hookPath?: string, steps: Array<{label:string, argv:string[]}>}} input
 */
export function computeD0ProofKey({ root, hookPath = DEFAULT_HOOK, steps }) {
  const hookRel = path
    .relative(root, path.isAbsolute(hookPath) ? hookPath : path.join(root, hookPath))
    .split(path.sep)
    .join("/");
  const hookText = readTextIfExists(root, hookRel) ?? readTextIfExists(root, hookPath) ?? "";
  const commandPayload = steps.map((s) => ({ label: s.label, argv: s.argv }));
  const scripts = [
    ...new Set(
      steps
        .map((s) => s.argv)
        .filter(isLocalScriptArg)
        .map((argv) => argv[1] ?? ""),
    ),
  ].sort();
  const scriptPayload = scripts.map((rel) => ({
    rel,
    sha256: sha256(readTextIfExists(root, rel) ?? `MISSING:${rel}`),
  }));
  return {
    version: PROOF_VERSION,
    hookSha256: sha256(hookText),
    commandsSha256: sha256(JSON.stringify(commandPayload)),
    scriptsSha256: sha256(JSON.stringify(scriptPayload)),
    commandCount: steps.length,
  };
}

/** @param {string} root */
export function proofPath(root) {
  return path.join(root, DEFAULT_PROOF);
}

/** @param {string} root */
export function readD0Proof(root) {
  try {
    const raw = fs.readFileSync(proofPath(root), "utf8");
    const parsed = /** @type {unknown} */ (JSON.parse(raw));
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    const p = /** @type {Record<string, unknown>} */ (parsed);
    if (p["version"] !== PROOF_VERSION || p["kind"] !== "d0") {
      return null;
    }
    if (typeof p["tree"] !== "string" || typeof p["commandsSha256"] !== "string") {
      return null;
    }
    if (typeof p["scriptsSha256"] !== "string" || typeof p["hookSha256"] !== "string") {
      return null;
    }
    return /** @type {{version:1,kind:"d0",tree:string,commandsSha256:string,scriptsSha256:string,hookSha256:string,commandCount:number,passedAt:string}} */ (
      p
    );
  } catch {
    return null;
  }
}

/**
 * @param {string} root
 * @param {{tree:string,commandsSha256:string,scriptsSha256:string,hookSha256:string,commandCount:number}} key
 */
export function writeD0Proof(root, key) {
  const file = proofPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const payload = {
    version: PROOF_VERSION,
    kind: "d0",
    tree: key.tree,
    commandsSha256: key.commandsSha256,
    scriptsSha256: key.scriptsSha256,
    hookSha256: key.hookSha256,
    commandCount: key.commandCount,
    passedAt: new Date().toISOString(),
  };
  fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return file;
}

/**
 * @param {string} root
 * @param {string[]} args
 */
function gitOut(root, args) {
  const r = runGateStep("git", args, { cwd: root, echo: false, timeoutMs: 15_000 });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** @param {string} root */
export function currentIndexTree(root) {
  return gitOut(root, ["write-tree"]);
}

/** @param {string} root */
export function currentHeadTree(root) {
  return gitOut(root, ["rev-parse", "HEAD^{tree}"]);
}

/**
 * @param {string} root
 * @param {string} hookPath
 */
export function loadD0Steps(root, hookPath = path.join(root, DEFAULT_HOOK)) {
  let hookText;
  try {
    hookText = fs.readFileSync(hookPath, "utf8");
  } catch {
    return { ok: /** @type {const} */ (false), error: `读不到钩子：${hookPath}` };
  }
  const parsed = parseD0RunLines(hookText);
  if (!parsed.closed) {
    return { ok: /** @type {const} */ (false), error: "D0 组解析不完整（缺闭合引号）" };
  }
  if (parsed.steps.length === 0) {
    return { ok: /** @type {const} */ (false), error: "D0 组没有解析到步骤" };
  }
  return { ok: /** @type {const} */ (true), steps: parsed.steps, hookText };
}

/**
 * @param {{root: string, tree: string | null, hookPath?: string}} input
 */
export function checkD0Proof(input) {
  const { root, tree } = input;
  const hookPath = input.hookPath ?? path.join(root, DEFAULT_HOOK);
  if (!tree) {
    return { hit: false, reason: "取不到树哈希" };
  }
  const loaded = loadD0Steps(root, hookPath);
  if (!loaded.ok) {
    return { hit: false, reason: loaded.error };
  }
  const key = computeD0ProofKey({ root, hookPath, steps: loaded.steps });
  const proof = readD0Proof(root);
  if (!proof) {
    return { hit: false, reason: "没有本机 D0 凭证" };
  }
  if (proof.tree !== tree) {
    return { hit: false, reason: "树哈希不匹配" };
  }
  if (proof.commandsSha256 !== key.commandsSha256) {
    return { hit: false, reason: "D0 命令清单变了" };
  }
  if (proof.scriptsSha256 !== key.scriptsSha256) {
    return { hit: false, reason: "D0 脚本内容变了" };
  }
  if (proof.hookSha256 !== key.hookSha256) {
    return { hit: false, reason: "pre-commit 钩子内容变了" };
  }
  return { hit: true, reason: null, proof, key: { ...key, tree } };
}

/**
 * @param {{root: string, tree: string | null, hookPath?: string}} input
 */
export function markD0Proof(input) {
  const { root, tree } = input;
  const hookPath = input.hookPath ?? path.join(root, DEFAULT_HOOK);
  if (!tree) {
    return { ok: false, reason: "取不到树哈希" };
  }
  const loaded = loadD0Steps(root, hookPath);
  if (!loaded.ok) {
    return { ok: false, reason: loaded.error };
  }
  const key = { ...computeD0ProofKey({ root, hookPath, steps: loaded.steps }), tree };
  const file = writeD0Proof(root, key);
  return { ok: true, file, key };
}

/**
 * premerge light 档：命中 D0 凭证时把绿色读数写入 results；命中返回 true。
 * @param {{root:string, lightRecompute:boolean, commands:Array<{label:string}>, localTier:Set<string>, key:string, label:string, results:Array<{key:string,label:string,code:number,output:string}>}} input
 */
export function applyD0LightProof(input) {
  const { root, lightRecompute, commands, localTier, key, label, results } = input;
  if (!lightRecompute) {
    return false;
  }
  const proof = checkD0Proof({ root, tree: currentHeadTree(root) });
  const allD0 =
    commands.length > 0 &&
    commands.length === localTier.size &&
    commands.every((c) => localTier.has(c.label));
  if (!proof.hit || !allD0) {
    return false;
  }
  console.log(
    `[premerge] D0 凭证命中（同一 HEAD 树 + 同一 D0 清单已全绿，${proof.proof?.passedAt ?? "?"}）→ 跳过 ${commands.length} 条重复执行（读自缓存）。`,
  );
  results.push({
    key,
    label,
    code: 0,
    output:
      "[premerge] D0 凭证命中（读自缓存）：同一 HEAD 树 + 同一 D0 清单已全绿，跳过重复执行。\n[base-check] 总结：current-green（0 条红，凭证复用）。\n",
  });
  return true;
}

/** @param {string[]} argv */
function parseCli(argv) {
  const out = { mode: "", root: process.cwd(), hook: "" };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (
      a === "--check-staged" ||
      a === "--check-head" ||
      a === "--mark-staged" ||
      a === "--mark-head"
    ) {
      out.mode = a;
    } else if (a === "--root") {
      out.root = argv[++i] ?? out.root;
    } else if (a === "--hook") {
      out.hook = argv[++i] ?? out.hook;
    }
  }
  return out;
}

function main() {
  const cli = parseCli(scriptArgs());
  const root = path.resolve(cli.root);
  const hookPath = cli.hook ? path.resolve(root, cli.hook) : path.join(root, DEFAULT_HOOK);
  const tree =
    cli.mode === "--check-staged" || cli.mode === "--mark-staged"
      ? currentIndexTree(root)
      : cli.mode === "--check-head" || cli.mode === "--mark-head"
        ? currentHeadTree(root)
        : null;
  if (cli.mode.startsWith("--check-")) {
    const r = checkD0Proof({ root, tree, hookPath });
    if (r.hit) {
      console.log(
        `[d0-proof] 命中：同一树 + 同一 D0 清单已全绿（${r.proof?.passedAt ?? "?"}，${r.key?.commandCount ?? 0} 步）→ 跳过重复执行`,
      );
      process.exit(0);
    }
    console.log(`[d0-proof] 未命中：${r.reason}\n`.trimEnd());
    process.exit(1);
  }
  if (cli.mode.startsWith("--mark-")) {
    const r = markD0Proof({ root, tree, hookPath });
    if (r.ok) {
      console.log(
        `[d0-proof] 已记录 D0 凭证（${r.key?.commandCount ?? 0} 步，tree ${(r.key?.tree ?? "").slice(0, 12)}）`,
      );
      process.exit(0);
    }
    console.error(`[d0-proof] 未记录：${r.reason}`);
    process.exit(2);
  }
  console.error(
    "用法：node scripts/gates/d0-proof.mjs --check-staged|--check-head|--mark-staged|--mark-head [--root <dir>] [--hook <path>]",
  );
  process.exit(2);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename;
if (isDirectRun) {
  main();
}

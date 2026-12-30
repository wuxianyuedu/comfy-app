/**
 * shell-inputs.mjs — 「壳源码有没有变过」的内容指纹（唯一实现）。
 *
 * 判据从 mtime 换成内容摘要：`touch` 一个没改过的文件、`git checkout` 换回旧版本、
 * 同一秒内的等长改写，时间戳都会给出与事实相反的结论。内容指纹只认字节，这三类都不误判。
 *
 * 消费方两处：`preflight.mjs` 的 `shellStaleWarning()`（启动预检 + 提交门禁
 * `shell-gate.mjs` 复用），以及 `scripts/build/shell-input-stamp.mjs`（构建成功后把
 * 「编出这只壳时的输入指纹」写到壳旁）。
 *
 * 戳记（`SHELL_INPUTS_STAMP`）与壳 exe 同目录、落在 `src-tauri/target/` 下不入库。
 * 它连同**那只 exe 的 mtime 与大小**一起记：exe 被换过（手敲 cargo build、从 nightly
 * 取回的新壳）时戳记不再是这只 exe 的描述，调用方退回 mtime 判据 —— 降级而不是失效。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** 壳输入的五项（相对仓库根）—— 与 `shell-gate.mjs` 的 `SHELL_INPUT_RE` 同集合：改一处必须同改另一处。 */
export const SHELL_INPUT_PATHS = [
  "src-tauri/tauri.conf.json",
  "src-tauri/build.rs",
  "src-tauri/src",
  "src-tauri/splash-assets",
  "src-tauri/icons",
];

/** 戳记文件名（与壳 exe 同目录；`target/` 不入库）。 */
export const SHELL_INPUTS_STAMP = ".comfy-shell-inputs.json";

/** 壳输入的五项展开成绝对路径（目录不展开内部文件）。 */
/** @param {string} root @returns {string[]} */
export function shellInputTargets(root) {
  return SHELL_INPUT_PATHS.map((rel) => path.join(root, ...rel.split("/")));
}

/** 递归列出目录下的文件（读不到就跳过）。 */
/** @param {string} dir @returns {string[]} */
function walkFiles(dir) {
  /** @type {string[]} */
  const out = [];
  /** @type {fs.Dirent[]} */
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

/**
 * 把 targets 展开成「仓库根相对的 posix 路径 → 绝对路径」并按相对路径排序
 * （目录遍历顺序随文件系统变，排序后组合摘要才是确定的）。
 */
/**
 * @param {string[]} targets 绝对路径（文件或目录）
 * @param {string} root 用于算相对路径的仓库根
 * @returns {Array<{rel: string, abs: string}>}
 */
function expandInputs(targets, root) {
  /** @type {Map<string, string>} */
  const relToAbs = new Map();
  for (const target of targets) {
    let stat;
    try {
      stat = fs.statSync(target);
    } catch {
      continue;
    }
    /** @type {string[]} */
    const files = stat.isDirectory() ? walkFiles(target) : stat.isFile() ? [target] : [];
    for (const abs of files) {
      relToAbs.set(path.relative(root, abs).split(path.sep).join("/"), abs);
    }
  }
  return [...relToAbs.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([rel, abs]) => ({ rel, abs }));
}

/**
 * 壳输入的内容指纹：逐文件 sha256，再按相对路径排序拼一份组合 sha256。
 * 只读字节，不看 mtime / size —— 这正是它和时间戳判据的区别。
 *
 * 实测代价（本机、本仓当前 63 个壳输入 / 4.8 MB）：一次约 9 ms。
 * 启动时只问一次、提交门禁只问一次，这个量级不必再做按 mtime 的哈希缓存。
 *
 * 一个壳输入文件都没找到时回空串（= 「没有可记的指纹」，不冒充一份有效摘要）。
 */
/**
 * @param {string[]} targets 绝对路径（文件或目录）
 * @param {string} root 仓库根（算相对路径用）
 * @returns {string} 64 位小写十六进制，或 ""（没有壳输入）
 */
export function shellInputsHash(targets, root) {
  const inputs = expandInputs(targets, root);
  if (inputs.length === 0) {
    return "";
  }
  const combined = crypto.createHash("sha256");
  for (const { rel, abs } of inputs) {
    let digest;
    try {
      digest = crypto.createHash("sha256").update(fs.readFileSync(abs)).digest("hex");
    } catch {
      /* 读不到的文件按「不可读」占位：文件消失与否本身也会改变指纹，不会静默放行 */
      digest = "unreadable";
    }
    combined.update(`${rel}\u0000${digest}\u0000`);
  }
  return combined.digest("hex");
}

/** 戳记的落点：与壳 exe 同目录。 */
/** @param {string} shellExe @returns {string} */
export function shellInputsStampPath(shellExe) {
  return path.join(path.dirname(shellExe), SHELL_INPUTS_STAMP);
}

/**
 * 把「一个壳输入指纹 + 这只 exe 的 mtime/size」写到壳 exe 旁。
 *
 * 指纹由调用方给，不在这里现算 —— 两个来源：
 *   · 本地编壳：`recordShellInputsStamp()` 按当前检出算（下面那个函数）；
 *   · 从 nightly 取回的壳：指纹来自构建信息附件（那只壳是在哪份源码上编的，
 *     只有构建端知道），本地检出算出来的不是它。
 *
 * exe 读不到就回 null（没有可描述的壳）；写不进去也回 null（不抛）—— 戳记丢了最坏是
 * 下次启动退回 mtime 判据，不该让构建失败。
 */
/**
 * @param {string} shellExe
 * @param {string} inputsHash
 * @returns {{inputsHash: string, stampPath: string} | null}
 */
export function writeShellInputsStamp(shellExe, inputsHash) {
  let stat;
  try {
    stat = fs.statSync(shellExe);
  } catch {
    return null;
  }
  if (!stat.isFile() || !inputsHash) {
    return null;
  }
  const stampPath = shellInputsStampPath(shellExe);
  try {
    fs.writeFileSync(
      stampPath,
      `${JSON.stringify(
        {
          inputsHash,
          exeMtimeMs: stat.mtimeMs,
          exeSize: stat.size,
          builtAt: new Date().toISOString(),
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
  } catch {
    return null;
  }
  return { inputsHash, stampPath };
}

/** 本地编壳收尾：按当前检出算一遍壳输入指纹，再写到壳 exe 旁。 */
/**
 * @param {string} shellExe
 * @param {string} root
 * @returns {{inputsHash: string, stampPath: string} | null}
 */
export function recordShellInputsStamp(shellExe, root) {
  return writeShellInputsStamp(shellExe, shellInputsHash(shellInputTargets(root), root));
}

/**
 * 读壳旁的输入指纹戳记。读不到 / 坏 JSON / 缺字段都回 null（按「没有戳记」处理）。
 */
/**
 * @param {string} shellExe
 * @returns {{inputsHash: string, exeMtimeMs: number, exeSize: number, builtAt: string} | null}
 */
export function readShellInputsStamp(shellExe) {
  let raw;
  try {
    raw = fs.readFileSync(shellInputsStampPath(shellExe), "utf8");
  } catch {
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  /** @type {Record<string, unknown>} */
  const rec = parsed;
  const inputsHash = typeof rec["inputsHash"] === "string" ? rec["inputsHash"].trim() : "";
  const exeMtimeMs = typeof rec["exeMtimeMs"] === "number" ? rec["exeMtimeMs"] : Number.NaN;
  const exeSize = typeof rec["exeSize"] === "number" ? rec["exeSize"] : Number.NaN;
  if (!inputsHash || !Number.isFinite(exeMtimeMs) || !Number.isFinite(exeSize)) {
    return null;
  }
  return {
    inputsHash,
    exeMtimeMs,
    exeSize,
    builtAt: typeof rec["builtAt"] === "string" ? rec["builtAt"] : "",
  };
}

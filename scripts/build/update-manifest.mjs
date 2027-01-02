#!/usr/bin/env node
/**
 * update-manifest.mjs — 从 `pnpm tauri build` 的签名产物生成 Tauri v2 静态更新清单 `latest.json`。
 *
 * 它补的是「更新通道」的最后一格：`bundle.createUpdaterArtifacts` 只产安装包与 `.sig`，
 * 客户端 `tauri-plugin-updater` 读的是托管在 HTTPS 上的 `latest.json`（version / pub_date /
 * notes / platforms.{target}.{url,signature}）。本脚本只读盘上的 `bundle/` 与版本号，
 * 不构建、不重签、不猜缺失项的产物名。
 *
 * 平台边界：官方发布与自动更新仅支持 Windows，只收集 Windows NSIS / MSI 安装包；
 * Linux / macOS 本地构建产物不进入更新清单。
 *
 * 用法：
 *   node scripts/build/update-manifest.mjs --out updater/latest.json
 *   node scripts/build/update-manifest.mjs --bundle-dir <dir> --base-url <url> --out <file>
 *   node scripts/build/update-manifest.mjs --dry-run          # 只打印清单，不写盘
 *
 * 退出码：0 生成完成（或 dry-run 打印完成）；1 缺件 / 有歧义 / 写盘失败；2 参数缺失。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const DEFAULT_BUNDLE_DIR = path.join("src-tauri", "target", "release", "bundle");
const DEFAULT_TAURI_CONF = path.join("src-tauri", "tauri.conf.json");
const DEFAULT_OUT = path.join("updater", "latest.json");
const DEFAULT_BASE_URL = "https://github.com/wuxianyuedu/comfy-app/releases/download/nightly";

export const UPDATE_MANIFEST_ASSET = "latest.json";
export const UPDATE_SIGNATURE_EXT = ".sig";

/**
 * @typedef {{ url: string, signature: string }} PlatformEntry
 * @typedef {{ file: string, absPath: string, sigPath: string, signature: string }} SignedInstaller
 * @typedef {{ log?: (line: string) => void, error?: (line: string) => void,
 *   readFileSync?: typeof fs.readFileSync }} ManifestIo
 * @typedef {{ bundleDir: string, tauriConf: string, outFile: string, baseUrl: string,
 *   version: string, notes: string, pubDate: string, dryRun: boolean }} ManifestArgs
 */

/**
 * 读取 `tauri.conf.json` 的版本号（与 package.json / Cargo.toml 由 D7 守卫对齐）。
 * @param {string} confPath @param {typeof fs.readFileSync} [read] @returns {string}
 */
export function readAppVersion(confPath, read = fs.readFileSync) {
  const parsed = JSON.parse(String(read(confPath, "utf8")));
  const version = typeof parsed?.version === "string" ? parsed.version.trim() : "";
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`tauri.conf.json 的 version 不合法：${JSON.stringify(parsed?.version)}`);
  }
  return version;
}

/** 规范化下载基址：去尾斜杠、强制 HTTPS（release 版 updater 拒绝明文 HTTP）。 */
/**
 * @param {string | undefined} raw @returns {string}
 */
export function normalizeBaseUrl(raw) {
  const value = String(raw ?? "")
    .trim()
    .replace(/\/+$/u, "");
  if (!/^https:\/\/[^/]+/u.test(value)) {
    throw new Error(`--base-url 必须是 HTTPS 地址，实得 ${JSON.stringify(raw)}`);
  }
  return value;
}

/** 从文件名读架构：x64/x86_64 → x86_64；arm64/aarch64 → aarch64；否则给调用方兜底。 */
/**
 * @param {string} filename @returns {"aarch64" | "x86_64" | null}
 */
export function archFromFilename(filename) {
  const lower = String(filename).toLowerCase();
  if (/arm64|aarch64/u.test(lower)) {
    return "aarch64";
  }
  if (/x64|x86_64/u.test(lower)) {
    return "x86_64";
  }
  return null;
}

/**
 * 找一类安装包（目录 + 扩展名）并配对 `.sig`；0 个返回 null，多个报歧义，有包缺签名报缺件。
 * @param {string} dir @param {string} ext
 * @returns {SignedInstaller | null}
 */
function readSignedInstaller(dir, ext) {
  if (!fs.existsSync(dir)) {
    return null;
  }
  const entries = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(ext))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
  if (entries.length === 0) {
    return null;
  }
  if (entries.length > 1) {
    throw new Error(`${dir} 下有多个 ${ext} 安装包，无法判断该发哪一个：${entries.join("、")}`);
  }
  const file = entries[0];
  if (!file) {
    return null;
  }
  const absPath = path.join(dir, file);
  const sigPath = `${absPath}${UPDATE_SIGNATURE_EXT}`;
  if (!fs.existsSync(sigPath)) {
    throw new Error(
      `缺少签名文件 ${path.relative(ROOT, sigPath)} —— 确认构建时设置了 TAURI_SIGNING_PRIVATE_KEY 且 bundle.createUpdaterArtifacts=true`,
    );
  }
  const signature = fs.readFileSync(sigPath, "utf8").trim();
  if (signature === "") {
    throw new Error(`签名文件为空：${path.relative(ROOT, sigPath)}`);
  }
  return { absPath, file, signature, sigPath };
}

/**
 * @param {string} baseUrl @param {string} filename @returns {string}
 */
function platformUrl(baseUrl, filename) {
  return `${baseUrl}/${encodeURIComponent(filename)}`;
}

/**
 * 扫描 bundle 目录并构建静态清单 platforms 表。
 * Windows：nsis/msi 各自成专用键，并保留 `windows-x86_64` 作为旧目标兜底（优先 nsis）。
 * @param {string} bundleDir @param {string} baseUrl
 * @returns {Record<string, PlatformEntry>}
 */
export function collectPlatformEntries(bundleDir, baseUrl) {
  const nsis = readSignedInstaller(path.join(bundleDir, "nsis"), ".exe");
  const msi = readSignedInstaller(path.join(bundleDir, "msi"), ".msi");
  if (!nsis && !msi) {
    throw new Error(
      `没有找到带签名的 Windows 更新安装包（${path.join(bundleDir, "nsis|msi")} 下缺 .exe/.msi 或 .sig）`,
    );
  }
  /** @type {Record<string, PlatformEntry>} */
  const entries = {};
  if (nsis) {
    const arch = archFromFilename(nsis.file) ?? "x86_64";
    entries[`windows-${arch}-nsis`] = {
      url: platformUrl(baseUrl, nsis.file),
      signature: nsis.signature,
    };
    entries[`windows-${arch}`] = {
      url: platformUrl(baseUrl, nsis.file),
      signature: nsis.signature,
    };
  }
  if (msi) {
    const arch = archFromFilename(msi.file) ?? "x86_64";
    const fallbackKey = `windows-${arch}`;
    entries[`windows-${arch}-msi`] = {
      url: platformUrl(baseUrl, msi.file),
      signature: msi.signature,
    };
    if (!Object.hasOwn(entries, fallbackKey)) {
      entries[fallbackKey] = {
        url: platformUrl(baseUrl, msi.file),
        signature: msi.signature,
      };
    }
  }
  return entries;
}

/**
 * 组装静态清单（字段顺序稳定，便于 diff 与测试）。
 * @param {{ version?: unknown, notes?: string, pubDate?: string, platforms: Record<string, PlatformEntry> }} input
 * @returns {{ version: string, notes: string, pub_date: string, platforms: Record<string, PlatformEntry> }}
 */
export function buildManifest(input) {
  const version = String(input.version ?? "").trim();
  if (!version) {
    throw new Error("缺少版本号");
  }
  return {
    version,
    notes: input.notes || `ComfyAPP ${version}`,
    pub_date: input.pubDate || new Date().toISOString(),
    platforms: input.platforms,
  };
}

/**
 * 解析 CLI 参数。
 * @param {Array<string>} argv @returns {ManifestArgs}
 */
function parseArgs(argv) {
  /** @param {string} name @param {string} [fallback] @returns {string} */
  const flag = (name, fallback = "") => {
    const i = argv.indexOf(name);
    return i === -1 ? fallback : String(argv[i + 1] ?? "");
  };
  return {
    bundleDir: flag("--bundle-dir", process.env["DESKTOP_BUNDLE_DIR"] || DEFAULT_BUNDLE_DIR),
    tauriConf: flag("--tauri-conf", DEFAULT_TAURI_CONF),
    outFile: flag("--out", DEFAULT_OUT),
    baseUrl: flag("--base-url", process.env["UPDATE_MANIFEST_BASE_URL"] || DEFAULT_BASE_URL),
    version: flag("--version"),
    notes: flag("--notes"),
    pubDate: flag("--pub-date"),
    dryRun: argv.includes("--dry-run"),
  };
}

/**
 * 主流程：读版本 → 收集签名件 → 写清单（或 dry-run 打印）。
 * @param {Array<string>} [argv] @param {ManifestIo} [io] @returns {number}
 */
export function main(argv = scriptArgs(), io = {}) {
  /** @type {(line: string) => void} */
  const log = io.log ?? ((line) => writeStdout(`${line}\n`));
  /** @type {(line: string) => void} */
  const err = io.error ?? ((line) => process.stderr.write(`${line}\n`));
  const args = parseArgs(argv);
  try {
    const bundleDir = path.resolve(ROOT, args.bundleDir);
    const confPath = path.resolve(ROOT, args.tauriConf);
    const version = args.version || readAppVersion(confPath, io.readFileSync);
    const baseUrl = normalizeBaseUrl(args.baseUrl);
    const platforms = collectPlatformEntries(bundleDir, baseUrl);
    const manifest = buildManifest({
      version,
      notes: args.notes,
      pubDate: args.pubDate,
      platforms,
    });
    const text = `${JSON.stringify(manifest, null, 2)}\n`;
    if (args.dryRun) {
      log(
        `[update-manifest] --dry-run：版本 ${version}，平台 ${Object.keys(platforms).join("、")}`,
      );
      log(text.trimEnd());
      return 0;
    }
    const outFile = path.resolve(ROOT, args.outFile);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, text, "utf8");
    log(
      `[update-manifest] ✓ ${path.relative(ROOT, outFile)}（版本 ${version}，${Object.keys(platforms).length} 个平台键）`,
    );
    return 0;
  } catch (error) {
    err(`[update-manifest] ✗ ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  process.exitCode = main();
}

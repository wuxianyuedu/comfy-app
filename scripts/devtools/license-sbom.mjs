#!/usr/bin/env node
/**
 * license-sbom.mjs — 依赖许可证清单 + CycloneDX SBOM 生成 / 门禁（ISSUE #5409）。
 *
 * 两条依赖面各取一份事实，不引入新依赖、不联网：
 *   · npm：pnpm 自带的 `pnpm licenses list --json`（从已装 node_modules 读，离线可用）；
 *   · Rust：src-tauri/Cargo.lock 的包清单 + $CARGO_HOME/registry/src 下各 crate 的
 *     Cargo.toml 里 `license` 字段（本地缓存已有则读得到，读不到就如实标 unknown）。
 *
 * 判据只有这一份（硬规则 20）：纯函数给 CLI 与单测共用；CLI 只负责取数与落盘。
 * 用法：
 *   node scripts/devtools/license-sbom.mjs generate [--out <path>]
 *   node scripts/devtools/license-sbom.mjs check    # 校验依赖（可给输入文件与开关）
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { runPnpmSync } from "../launcher-core/shell.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const CARGO_LOCK = path.join(ROOT, "src-tauri", "Cargo.lock");

/** 宽松许可（可随桌面包分发，保留署名即可）。按 SPDX 表达式的首段判。 */
export const ALLOW_LICENSES = [
  "MIT",
  "APACHE-2.0",
  "BSD-2-CLAUSE",
  "BSD-3-CLAUSE",
  "ISC",
  "UNLICENSE",
  "CC0-1.0",
  "ZLIB",
  "MPL-2.0",
  "0BSD",
];

/** 强 copyleft / 非商业 / 源可用限制：桌面闭源分发会触发义务或不允许。 */
export const DENY_PATTERNS = [
  /^AGPL(?:V|\b|-)/i,
  /^GPL(?:V|\b|-)/i,
  /^SSPL(?:V|\b|-)/i,
  /^BSL(?:V|\b|-)/i,
  /^CC-BY-NC(?:-|\b)/i,
  /^PROPRIETARY\b/i,
];

/** 弱 copyleft：静态链接的桌面包要逐个看义务，先归 unknown 让人审，不自动放行。 */
export const REVIEW_PATTERNS = [/^LGPL(?:V|\b|-)/i];

/**
 * 许可证分类：allow / deny / unknown。SPDX 复合表达式按
 * 「任一段命中 deny 即 deny；否则任一段在白名单即 allow；否则 unknown」收窄，
 * 宁可 unknown 也不把不清楚的件判成可分发。
 * @param {unknown} raw
 * @returns {"allow" | "deny" | "unknown"}
 */
export function classifyLicense(raw) {
  if (typeof raw !== "string" || raw.trim() === "") {
    return "unknown";
  }
  const parts = raw
    .replaceAll(/[()]/g, " ")
    .split(/\s+(?:OR|AND|WITH)\s+/i)
    .map((part) => part.trim().toUpperCase())
    .filter((part) => part !== "");
  if (parts.length === 0) {
    return "unknown";
  }
  if (parts.some((part) => DENY_PATTERNS.some((pattern) => pattern.test(part)))) {
    return "deny";
  }
  if (parts.some((part) => REVIEW_PATTERNS.some((pattern) => pattern.test(part)))) {
    return "unknown";
  }
  return parts.some((part) => ALLOW_LICENSES.includes(part)) ? "allow" : "unknown";
}

/**
 * 解析 Cargo.lock 的 [[package]] 块，只收 registry 来源（本地 path 包不进 SBOM）。
 * @param {string} text
 * @returns {Array<{ name: string, version: string, source: string }>}
 */
export function parseCargoLock(text) {
  /** @type {Array<{ name: string, version: string, source: string }>} */
  const rows = [];
  for (const block of text.split("[[package]]").slice(1)) {
    const name = /^name\s*=\s*"(?<value>[^"]+)"/m.exec(block)?.groups?.["value"];
    const version = /^version\s*=\s*"(?<value>[^"]+)"/m.exec(block)?.groups?.["value"];
    const source = /^source\s*=\s*"(?<value>[^"]+)"/m.exec(block)?.groups?.["value"] ?? "";
    if (name === undefined || version === undefined) {
      continue;
    }
    if (!source.startsWith("registry+") && !source.startsWith("git+")) {
      continue;
    }
    rows.push({ name, version, source });
  }
  return rows;
}

/**
 * 本地许可证正文的文件名形状（宽口径：`LICENSE` / `LICENCE` / `COPYING` / `NOTICE` 及其后缀变体）。
 *
 * 只读包根那一层的**文件**、不递归：正文就住在那儿，递归会把测试夹具里的同名文件也读进来。
 */
const LICENSE_FILE_RE = /^(?:licen[cs]e|copying|notice)(?:[.-][^/]*)?$/i;

/**
 * 读一份已安装包目录的许可证正文（离线；读不到返回 `null`，不猜、不编）。
 *
 * @param {string} pkgDir 包根目录的绝对路径
 * @returns {string | null}
 */
export function readLicenseText(pkgDir) {
  let names;
  try {
    names = fs.readdirSync(pkgDir);
  } catch {
    return null;
  }
  const candidates = names.filter((name) => LICENSE_FILE_RE.test(name)).sort();
  const hit = candidates.length > 0 ? (candidates[0] ?? null) : null;
  if (hit === null) {
    return null;
  }
  const abs = path.join(pkgDir, hit);
  try {
    if (!fs.statSync(abs).isFile()) {
      return null;
    }
    const text = fs.readFileSync(abs, "utf8").trim();
    return text === "" ? null : text;
  } catch {
    return null;
  }
}

/**
 * 读一份已安装包的身份（`package.json` 的 `name` / `version` / `license`）。
 *
 * store 里的路径带着 peer 后缀与 `+` 转义，按路径反解版本不可靠 —— 就地问 package.json。
 *
 * @param {string} pkgDir
 * @returns {{ name: string, version: string, license: string } | null}
 */
export function readPackageIdentity(pkgDir) {
  try {
    const parsed = /** @type {{ name?: unknown, version?: unknown, license?: unknown }} */ (
      JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"))
    );
    const name = typeof parsed.name === "string" ? parsed.name : "";
    const version = typeof parsed.version === "string" ? parsed.version : "";
    const license =
      typeof parsed.license === "string"
        ? parsed.license
        : typeof parsed.license === "object" && parsed.license !== null && "type" in parsed.license
          ? String(/** @type {{ type?: unknown }} */ (parsed.license).type ?? "")
          : "";
    return name === "" || version === "" ? null : { name, version, license };
  } catch {
    return null;
  }
}

/**
 * 从本地 cargo registry 缓存补许可证；读不到就 unknown（不联网、不猜）。
 * @param {Array<{ name: string, version: string, source: string }>} rows
 * @param {string} cargoHome
 * @returns {Array<{ name: string, version: string, license: string, ecosystem: "cargo" }>}
 */
function withCachedCargoLicenses(rows, cargoHome) {
  const srcRoots = [path.join(cargoHome, "registry", "src")];
  const cache = new Map();
  for (const root of srcRoots) {
    if (!fs.existsSync(root)) {
      continue;
    }
    for (const index of fs.readdirSync(root, { withFileTypes: true })) {
      if (!index.isDirectory()) {
        continue;
      }
      const base = path.join(root, index.name);
      for (const crate of fs.readdirSync(base, { withFileTypes: true })) {
        if (!crate.isDirectory()) {
          continue;
        }
        const manifest = path.join(base, crate.name, "Cargo.toml");
        if (!fs.existsSync(manifest)) {
          continue;
        }
        const match = /^license\s*=\s*"(?<value>[^"]+)"/m.exec(fs.readFileSync(manifest, "utf8"));
        if (match !== null) {
          cache.set(crate.name, match.groups?.["value"] ?? "unknown");
        }
      }
    }
  }
  return rows.map((row) => ({
    ecosystem: "cargo",
    name: row.name,
    version: row.version,
    license: cache.get(`${row.name}-${row.version}`) ?? "unknown",
  }));
}

/**
 * `pnpm licenses list --json` 的输出形状 → 扁平组件表。
 * @param {Record<string, Array<{ name: string, versions?: Array<string>, license?: string }>>} raw
 * @returns {Array<{ name: string, version: string, license: string, ecosystem: "npm" }>}
 */
export function flattenNpmLicenses(raw) {
  /** @type {Array<{ name: string, version: string, license: string, ecosystem: "npm" }>} */
  const rows = [];
  for (const [bucket, packages] of Object.entries(raw)) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    for (const pkg of packages ?? []) {
      const versions = Array.isArray(pkg.versions) ? pkg.versions : [];
      for (const version of versions.length > 0 ? versions : ["unknown"]) {
        rows.push({
          ecosystem: "npm",
          license: typeof pkg.license === "string" && pkg.license !== "" ? pkg.license : bucket,
          name: pkg.name,
          version,
        });
      }
    }
  }
  return rows;
}

/**
 * CycloneDX 风格 SBOM（只取判据要用的字段，不伪造完整规范）。
 * @param {Array<{ ecosystem: string, license: string, name: string, version: string }>} rows
 */
export function buildSbom(rows) {
  const seen = new Set();
  const components = rows
    .filter((row) => {
      const key = `${row.ecosystem}:${row.name}@${row.version}`;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    })
    .map((row) => ({
      "bom-ref": `${row.ecosystem}:${row.name}@${row.version}`,
      licenses: [{ license: { id: row.license === "unknown" ? "NOASSERTION" : row.license } }],
      name: row.name,
      purl: `pkg:${row.ecosystem}/${row.name}@${row.version}`,
      version: row.version,
    }));
  return {
    bomFormat: "CycloneDX",
    components,
    metadata: { component: { name: "comfy-app-t3", type: "application" } },
    specVersion: "1.5",
    version: 1,
  };
}

/**
 * 门禁：deny 即红；unknown 只记账不阻断（存量依赖里 license 字段缺失很常见，
 * 先把明确的禁入件挡住，再逐步收紧，避免一上来一片假红）。
 * @param {{ components: Array<{ name?: string, purl?: string, licenses?: Array<{ license?: { id?: string } }> }> }} sbom
 */
export function evaluateSbom(sbom) {
  /** @type {Array<{ purl: string, license: string }>} */
  const denied = [];
  /** @type {Array<{ purl: string, license: string }>} */
  const unknown = [];
  for (const component of sbom.components) {
    const license = component.licenses?.[0]?.license?.id ?? "NOASSERTION";
    const item = { license, purl: component.purl ?? component.name ?? "unknown" };
    const verdict = classifyLicense(license === "NOASSERTION" ? "" : license);
    if (verdict === "deny") {
      denied.push(item);
    } else if (verdict === "unknown") {
      unknown.push(item);
    }
  }
  return { denied, ok: denied.length === 0, unknown };
}

/**
 * 取 `pnpm licenses list --json` 的原始结果（`prod` 时只收生产依赖）。
 *
 * 由 Node 起 pnpm 一律走 shell.mjs 的唯一形态出口（硬规则 1）：
 * Windows 上直接 spawn `pnpm` 会选中 Node 起不来的批处理形态。
 *
 * @param {{ prod?: boolean }} [options]
 * @returns {Record<string, Array<{ name: string, versions?: Array<string>, license?: string, paths?: Array<string> }>>}
 */
export function readPnpmLicenses({ prod = false } = {}) {
  const args = ["licenses", "list", "--json", ...(prod ? ["--prod"] : [])];
  const listed = runPnpmSync(args, { cwd: ROOT });
  if (!listed.ok) {
    throw new Error(`pnpm licenses 读取失败：${listed.stderr || listed.error?.message || ""}`);
  }
  return JSON.parse(listed.stdout);
}

/**
 * Rust 侧组件表（`Cargo.lock` 的 registry 来源 + 本地 cargo 缓存里读得到的许可证 id）。
 * 读不到许可证就给 `unknown`（离线、不猜）。
 *
 * @param {string} [cargoHome]
 * @returns {Array<{ ecosystem: "cargo", name: string, version: string, license: string }>}
 */
export function collectCargoLicenseRows(cargoHome) {
  return withCachedCargoLicenses(
    parseCargoLock(fs.readFileSync(CARGO_LOCK, "utf8")),
    cargoHome ??
      process.env["CARGO_HOME"] ??
      path.join(process.env["USERPROFILE"] ?? "~", ".cargo"),
  );
}

/** 收集两侧依赖 → 组件表。 */
function collect() {
  const npmRows = flattenNpmLicenses(readPnpmLicenses());
  return [...npmRows, ...collectCargoLicenseRows()];
}

const USAGE = `[license-sbom] 用法：
  license-sbom.mjs generate [--out <path>]
  license-sbom.mjs check [--in <path>] [--json]
  license-sbom.mjs --help
说明：--json 是布尔开关；不给 --in 时从本机 pnpm / Cargo 缓存采集。
机器读要 stdout 只有 JSON：用 \`pnpm --silent license:check --json\`（--json 自动关 \`>>>\` 回显）。
退出码：0 = 通过 / 已生成；1 = 有 deny；2 = 用法错或读取失败。`;

/**
 * @param {Array<string>} argv
 * @param {{ writeOut?: (text: string) => void, writeErr?: (text: string) => void }} [io]
 * @returns {number} 退出码；不直接改 process.exitCode，便于 CLI 行为测试。
 */
export function runLicenseSbomCli(argv, io = {}) {
  const writeOut = io.writeOut ?? ((text) => writeStdout(text));
  const writeErr = io.writeErr ?? ((text) => process.stderr.write(text));
  const first = argv[0];
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
  const implicitCheck = first === undefined || first.startsWith("-");
  const command = implicitCheck ? "check" : first;
  const rest = implicitCheck ? argv : argv.slice(1);
  if (command === "--help" || command === "-h" || command === "help") {
    writeOut(`${USAGE}\n`);
    return 0;
  }
  if (command !== "generate" && command !== "check") {
    writeErr(`[license-sbom] 未知子命令：${command}\n${USAGE}\n`);
    return 2;
  }

  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      allowPositionals: false,
      options: {
        help: { type: "boolean", short: "h" },
        in: { type: "string" },
        json: { type: "boolean" },
        out: { type: "string" },
      },
      strict: true,
    });
  } catch (error) {
    writeErr(
      `[license-sbom] 参数错误：${error instanceof Error ? error.message : String(error)}\n${USAGE}\n`,
    );
    return 2;
  }
  if (parsed.values.help === true) {
    writeOut(`${USAGE}\n`);
    return 0;
  }
  if (command === "generate" && parsed.values.in !== undefined) {
    writeErr(`[license-sbom] generate 不接受 --in\n${USAGE}\n`);
    return 2;
  }
  if (command === "check" && parsed.values.out !== undefined) {
    writeErr(`[license-sbom] check 不接受 --out\n${USAGE}\n`);
    return 2;
  }
  /* 机器读只留 JSON（#6272）：不给 `--in` 时 `collect()` 会跑
   * `pnpm licenses list --json`，`>>>` 回显默认走 stdout。 */
  if (parsed.values.json === true) {
    process.env["COMFYAPP_ECHO_COMMANDS"] = "0";
  }

  try {
    if (command === "generate") {
      const sbom = buildSbom(collect());
      const out = parsed.values.out;
      const text = `${JSON.stringify(sbom, null, 2)}\n`;
      if (out === undefined) {
        writeOut(text);
      } else {
        fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
        fs.writeFileSync(path.resolve(out), text, "utf8");
        writeOut(`[license-sbom] 已生成 ${out}（${sbom.components.length} 组件）\n`);
      }
      return 0;
    }

    const input = parsed.values.in;
    const sbom =
      input === undefined
        ? buildSbom(collect())
        : JSON.parse(fs.readFileSync(path.resolve(input), "utf8"));
    const result = evaluateSbom(sbom);
    if (parsed.values.json === true) {
      writeOut(
        `${JSON.stringify(
          {
            componentCount: sbom.components.length,
            denied: result.denied,
            ok: result.ok,
            unknown: result.unknown,
          },
          null,
          2,
        )}\n`,
      );
    } else {
      writeOut(
        `[license-sbom] 组件 ${sbom.components.length} · deny ${result.denied.length} · unknown ${result.unknown.length}\n`,
      );
      for (const item of result.denied) {
        writeOut(`  [deny] ${item.purl} (${item.license})\n`);
      }
    }
    return result.ok ? 0 : 1;
  } catch (error) {
    writeErr(
      `[license-sbom] 执行失败：${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 2;
  }
}

function main() {
  process.exitCode = runLicenseSbomCli(scriptArgs());
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}

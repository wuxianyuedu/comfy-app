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
import { pathToFileURL } from "node:url";
import { runPnpmSync } from "../launcher-core/shell.mjs";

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
    const name = /^name\s*=\s*"(?<value>[^"]+)"/m.exec(block)?.groups?.value;
    const version = /^version\s*=\s*"(?<value>[^"]+)"/m.exec(block)?.groups?.value;
    const source = /^source\s*=\s*"(?<value>[^"]+)"/m.exec(block)?.groups?.value ?? "";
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
          cache.set(crate.name, match.groups?.value ?? "unknown");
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
 * @param {Record<string, Array<{ name: string, versions: Array<string>, license?: string }>>} raw
 * @returns {Array<{ name: string, version: string, license: string, ecosystem: "npm" }>}
 */
export function flattenNpmLicenses(raw) {
  /** @type {Array<{ name: string, version: string, license: string, ecosystem: "npm" }>} */
  const rows = [];
  for (const [bucket, packages] of Object.entries(raw)) {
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

/** 收集两侧依赖 → 组件表。 */
function collect() {
  /* 由 Node 起 pnpm 一律走 shell.mjs 的唯一形态出口（硬规则 1 / #576）：
   * Windows 上直接 spawn `pnpm` 会选中 Node 起不来的批处理形态。 */
  const listed = runPnpmSync(["licenses", "list", "--json"], { cwd: ROOT });
  if (!listed.ok) {
    throw new Error(`pnpm licenses 读取失败：${listed.stderr || listed.error?.message || ""}`);
  }
  const npmRaw = JSON.parse(listed.stdout);
  const npmRows = flattenNpmLicenses(npmRaw);
  const cargoRows = withCachedCargoLicenses(
    parseCargoLock(fs.readFileSync(CARGO_LOCK, "utf8")),
    process.env.CARGO_HOME ?? path.join(process.env.USERPROFILE ?? "~", ".cargo"),
  );
  return [...npmRows, ...cargoRows];
}

function main() {
  const [command = "check", ...rest] = process.argv.slice(2);
  /** @param {string} name */
  const flag = (name) => {
    const at = rest.indexOf(`--${name}`);
    if (at === -1) {
      return undefined;
    }
    return rest[at + 1];
  };
  if (command === "generate") {
    const sbom = buildSbom(collect());
    const out = flag("out");
    const text = `${JSON.stringify(sbom, null, 2)}\n`;
    if (out === undefined) {
      process.stdout.write(text);
    } else {
      fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
      fs.writeFileSync(path.resolve(out), text, "utf8");
      process.stdout.write(`[license-sbom] 已生成 ${out}（${sbom.components.length} 组件）\n`);
    }
    return;
  }
  if (command === "check") {
    const input = flag("in");
    const sbom =
      input === undefined
        ? buildSbom(collect())
        : JSON.parse(fs.readFileSync(path.resolve(input), "utf8"));
    const result = evaluateSbom(sbom);
    process.stdout.write(
      `[license-sbom] 组件 ${sbom.components.length} · deny ${result.denied.length} · unknown ${result.unknown.length}\n`,
    );
    for (const item of result.denied) {
      process.stdout.write(`  [deny] ${item.purl} (${item.license})\n`);
    }
    if (flag("json") !== undefined) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    }
    process.exitCode = result.ok ? 0 : 1;
    return;
  }
  process.stderr.write(
    "[license-sbom] 用法：generate [--out <path>] | check [--in <path>] [--json]\n",
  );
  process.exitCode = 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}

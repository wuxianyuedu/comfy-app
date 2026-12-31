/**
 * third-party-notices.mjs — 桌包随包的第三方许可证声明（`THIRD-PARTY-NOTICES.txt`）的生成器。
 *
 * 为什么要有：桌包把 npm 生产依赖（裁剪后的 `node_modules`）与 Rust 壳的依赖一起分发，
 * 宽松许可（MIT / Apache-2.0 / BSD / ISC / MPL-2.0 …）要求**随分发保留版权与许可声明**。
 * 许可证**合规判定**不在这里 —— 那归 `scripts/devtools/license-sbom.mjs`（白名单 / 禁入，
 * 判据只有一份）；本模块只回答「分发时该附哪份声明」，复用同一份采集口径（不另造第二条）。
 *
 * 形态：
 *   · npm 侧逐个生产依赖包读它装好的 `LICENSE*` / `COPYING*` / `NOTICE*` 正文（离线、
 *     不联网、不猜）；同一段正文在多份包里出现只印一次（正文内的版权行逐字保留）；
 *   · Rust 侧列 `Cargo.lock` 的 registry 来源包名与版本 + 许可证 id，本地缓存读得到时
 *     一并印正文，读不到如实标「许可证正文未随源码分发」；
 *   · 输出按包名 / 版本排序 —— 同一份锁文件两次生成必须逐字相同（构建可复现，
 *     产物层的「必须有这一件」判据才不会被一次无谓的抖动弄红）。
 */
import fs from "node:fs";
import path from "node:path";

import {
  collectCargoLicenseRows,
  readLicenseText,
  readPackageIdentity,
  readPnpmLicenses,
} from "../devtools/license-sbom.mjs";

/** 产物名（相对产物根）。构建步写它、产物层判据查它、白名单放行它 —— 唯一出处。 */
export const NOTICES_FILE_NAME = "THIRD-PARTY-NOTICES.txt";

/** 声明文件的头注（说明它不是许可全文合订本，而是分发包的署名义务清单）。 */
const HEADER = [
  "Comfy APP — Third-party notices",
  "",
  "This file lists third-party components distributed with the desktop package.",
  "Each entry keeps its license identifier and copyright text as shipped by its",
  "package; full license texts are reproduced once per distinct text.",
  "",
];

/**
 * 收集 npm 生产依赖的声明条目（按 `name@version` 排序）。
 *
 * `pnpm licenses list --json --prod` 的每个包带 `paths`（已装位置），就地问它的
 * `package.json` 与许可证正文 —— 不从路径字符串反解版本（store 路径带 peer 后缀与转义）。
 *
 * @returns {Array<{ name: string, version: string, license: string, text: string | null }>}
 */
export function collectNpmNotices() {
  const raw = readPnpmLicenses({ prod: true });
  /** @type {Map<string, { name: string, version: string, license: string, text: string | null }>} */
  const byKey = new Map();
  for (const list of Object.values(raw)) {
    for (const pkg of list) {
      for (const pkgDir of pkg.paths ?? []) {
        const identity = readPackageIdentity(pkgDir);
        if (identity === null) {
          continue;
        }
        const key = `${identity.name}@${identity.version}`;
        if (byKey.has(key)) {
          continue;
        }
        byKey.set(key, {
          ...identity,
          license: identity.license || pkg.license || "UNKNOWN",
          text: readLicenseText(pkgDir),
        });
      }
    }
  }
  return [...byKey.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, row]) => row);
}

/**
 * 收集 Rust 侧声明条目（`Cargo.lock` 的 registry 来源包 + 本地缓存里读得到的许可证 id）。
 *
 * @returns {Array<{ name: string, version: string, license: string }>}
 */
export function collectCargoNotices() {
  return collectCargoLicenseRows()
    .map((row) => ({ license: row.license, name: row.name, version: row.version }))
    .sort((a, b) => {
      if (a.name !== b.name) {
        return a.name < b.name ? -1 : 1;
      }
      return a.version < b.version ? -1 : a.version > b.version ? 1 : 0;
    });
}

/**
 * 渲染声明全文。**确定性**：条目排序、去重按正文归一化后的首次出现顺序。
 *
 * @param {{ npm: Array<{ name: string, version: string, license: string, text: string | null }>,
 *           cargo: Array<{ name: string, version: string, license: string }> }} input
 * @returns {string}
 */
export function renderNotices(input) {
  /** @type {string[]} */
  const lines = [...HEADER];
  // 渲染面自己排序（不依赖调用方给有序输入）：同一份输入两次生成逐字相同的保证住在这里。
  const npm = [...input.npm].sort((a, b) => {
    const left = `${a.name}@${a.version}`;
    const right = `${b.name}@${b.version}`;
    return left < right ? -1 : left > right ? 1 : 0;
  });
  const cargo = [...input.cargo].sort((a, b) => {
    const left = `${a.name}@${a.version}`;
    const right = `${b.name}@${b.version}`;
    return left < right ? -1 : left > right ? 1 : 0;
  });
  lines.push("## npm packages", "", `components: ${npm.length}`, "");
  for (const pkg of npm) {
    lines.push(`- ${pkg.name}@${pkg.version} — ${pkg.license}`);
  }
  lines.push("", "## License texts", "");

  /** @type {Map<string, string[]>} */
  const owners = new Map();
  for (const pkg of npm) {
    if (pkg.text === null) {
      continue;
    }
    const normalized = pkg.text.replaceAll("\r\n", "\n").trim();
    const owner = `${pkg.name}@${pkg.version}`;
    const list = owners.get(normalized);
    if (list === undefined) {
      owners.set(normalized, [owner]);
    } else {
      list.push(owner);
    }
  }
  for (const [text, list] of owners) {
    lines.push("---", `applies to: ${list.join(", ")}`, "", text, "");
  }
  lines.push(`distinct license texts: ${owners.size}`, "");

  lines.push("## Rust crates", "", `components: ${cargo.length}`, "");
  for (const crate of cargo) {
    lines.push(`- ${crate.name}@${crate.version} — ${crate.license}`);
  }
  lines.push(
    "",
    "Rust crate license texts are not bundled with the desktop package; the identifiers",
    "above are resolved from each crate's Cargo.toml when the local cargo cache has it.",
    "",
  );
  return `${lines.join("\n")}\n`;
}

/**
 * 取声明全文（生成器入口，构建步直接调）。
 *
 * @returns {string}
 */
export function buildThirdPartyNotices() {
  return renderNotices({ cargo: collectCargoNotices(), npm: collectNpmNotices() });
}

/**
 * 写声明文件到给定目录（构建步调用）。返回写入的字节数。
 *
 * @param {string} dir 产物目录（`src-tauri/static`）
 * @returns {{ path: string, bytes: number, npm: number, cargo: number, texts: number }}
 */
export function writeThirdPartyNotices(dir) {
  const npm = collectNpmNotices();
  const cargo = collectCargoNotices();
  const text = renderNotices({ cargo, npm });
  const target = path.join(dir, NOTICES_FILE_NAME);
  fs.writeFileSync(target, text, "utf8");
  const texts = new Set(npm.map((pkg) => pkg.text).filter((t) => t !== null)).size;
  return { bytes: text.length, cargo: cargo.length, npm: npm.length, path: target, texts };
}

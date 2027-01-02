#!/usr/bin/env node
/**
 * check-tracked-hygiene.cjs —— 提交物卫生硬闸：被 git 跟踪的路径里不许有未展开变量路径、
 * 非资产目录下的系统缓存 / 数据库二进制，以及非资产路径下超过阈值的二进制。
 *
 * 背景（提交物卫生）：Windows 脚本里的 `%SystemDrive%` 未展开，系统缓存 .db 落进仓库相对路径并被
 * 一次 lint 提交整目录带入；现有 check-tracked-secrets.cjs 只查凭据形状，没有判据看路径与
 * 二进制形态。本判据只读 git 跟踪清单（含暂存），不碰资产目录（public / docs / fixtures /
 * blender assets / icons）。
 *
 * 退出码：0 干净；1 有违规（逐条点名路径与类别）；2 git 不可用（不构成结论）。
 */
const fs = require("node:fs");
const path = require("node:path");
const { runCommand } = require("../lib/proc.mjs");
const repoContext = require("../lib/repo-context.cjs");

const TAG = "[tracked-hygiene]";
const VARIABLE_PATH_RE = /%[A-Za-z_][A-Za-z0-9_]*%|\$\{[^}]+\}|\$[A-Za-z_][A-Za-z0-9_]*/;
const DATABASE_EXT_RE = /\.(?:db|sqlite|sqlite3|ldb)$/i;
/** 5 MB；写成字面量便于阈值账提取（见 .gate-thresholds.json）。 */
const LARGE_BINARY_BYTES = 5_242_880;
/** 资产目录：真实图片 / 字体 / 模型 / 图标等允许二进制与数据库类夹具。 */
const ASSET_PREFIXES = [
  "public/",
  "docs/",
  "tests/fixtures/",
  "scripts/renderer/blender/assets/",
  "scripts/renderer/blender/addons/",
  "src-tauri/icons/",
];

/**
 * @param {string} file
 * @returns {boolean}
 */
function isAssetPath(file) {
  return ASSET_PREFIXES.some((prefix) => file.startsWith(prefix));
}

/**
 * 纯判据入口（用例直接打这里）。
 * @param {Array<{path: string, binary: boolean, size: number}>} entries
 * @returns {Array<{kind: string, path: string, size?: number}>}
 */
function findHygieneViolations(entries) {
  const violations = [];
  for (const entry of entries) {
    if (VARIABLE_PATH_RE.test(entry.path)) {
      violations.push({ kind: "未展开变量路径", path: entry.path });
    }
    if (!isAssetPath(entry.path) && DATABASE_EXT_RE.test(entry.path)) {
      violations.push({ kind: "非资产数据库文件", path: entry.path });
    }
    if (!isAssetPath(entry.path) && entry.binary && entry.size > LARGE_BINARY_BYTES) {
      violations.push({ kind: "非资产大二进制", path: entry.path, size: entry.size });
    }
  }
  return violations;
}

/**
 * 读 git 跟踪清单并补大小 / 二进制形态（前 8KB 含 NUL 即二进制，与 git grep -I 同口径）。
 * @param {string} root
 * @returns {{entries: Array<{path: string, binary: boolean, size: number}>, error: string | null}}
 */
function collectTrackedEntries(root) {
  let list = repoContext.getTrackedFiles(root);
  if (list === null) {
    const result = runCommand("git", ["ls-files", "-z"], {
      cwd: root,
      echo: false,
      timeoutMs: 30_000,
    });
    if (!result.ok) {
      return { entries: [], error: result.stderr || "git ls-files 失败" };
    }
    list = result.stdout.split("\0").filter((s) => s !== "");
  }
  const entries = [];
  for (const file of list) {
    let size = 0;
    let binary = false;
    try {
      const abs = path.join(root, file);
      const stat = fs.statSync(abs);
      size = stat.size;
      if (stat.isFile() && size > 0) {
        const fd = fs.openSync(abs, "r");
        try {
          const buf = Buffer.alloc(Math.min(8192, size));
          fs.readSync(fd, buf, 0, buf.length, 0);
          binary = buf.includes(0);
        } finally {
          fs.closeSync(fd);
        }
      }
    } catch {
      /* catch-ignore: 文件读不到只是少一条形态读数，仍按路径规则判并在清单里保留路径 */
    }
    entries.push({ binary, path: file, size });
  }
  return { entries, error: null };
}

/**
 * @param {string} [root]
 * @returns {number}
 */
function main(root = process.cwd()) {
  const { entries, error } = collectTrackedEntries(root);
  if (error !== null) {
    console.error(`${TAG} 取不到 git 跟踪清单（不构成结论）：${error}`);
    return 2;
  }
  const violations = findHygieneViolations(entries);
  if (violations.length > 0) {
    console.error(`${TAG} 发现 ${violations.length} 处提交物卫生违规：`);
    for (const violation of violations) {
      const sizeText =
        violation.size === undefined ? "" : `（${(violation.size / (1024 * 1024)).toFixed(1)} MB）`;
      console.error(`  · ${violation.kind}：${violation.path}${sizeText}`);
    }
    console.error(
      `${TAG} 修法：git rm --cached 违规路径；未展开的变量写法在脚本里展开，数据库 / 大二进制放资产目录或不入库。`,
    );
    return 1;
  }
  console.log(
    `${TAG} OK —— 被跟踪 ${entries.length} 个路径：未展开变量 0、非资产数据库 0、非资产大二进制 0（阈值 ${LARGE_BINARY_BYTES / (1024 * 1024)} MB）`,
  );
  return 0;
}

if (require.main === module) {
  process.exit(main());
}

module.exports = {
  ASSET_PREFIXES,
  DATABASE_EXT_RE,
  LARGE_BINARY_BYTES,
  VARIABLE_PATH_RE,
  collectTrackedEntries,
  findHygieneViolations,
  isAssetPath,
  main,
};

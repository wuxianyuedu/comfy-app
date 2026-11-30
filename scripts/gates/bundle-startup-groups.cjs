#!/usr/bin/env node
// @ts-nocheck -- 启动关键 chunk 分组读数（供 check-bundle-budget.cjs --summary 调用）
/**
 * 启动关键 chunk 分组 —— ISSUE #5391「CI 性能预算读数写进摘要」那一半。
 *
 * 为什么单开一份：`check-bundle-budget.cjs` 已经 845 行，逼近 R5 的 900 行硬闸；
 * 而这一格的职责与它不同 —— 那一份判「总量超没超」，这一份只做「从构建 manifest 里
 * 认出启动必载的那组 chunk 并量它们」，是**纯读数**，不参与任何判定。拆开两边都清楚。
 *
 * 数据源口径（不是猜文件名）：chunk 名是 Turbopack 的**内容哈希**，不存在「app.js」
 * 这种稳定名字可按；`next build` 落下的 `build-manifest.json` 里：
 *   · `rootMainFiles`  —— 每个页面 bootstrap 都要加载的根 chunk（实测 4 个）；
 *   · `polyfillFiles`  —— 启动即注入的 polyfill（实测 1 个）；
 * 这两组是「桌面壳冷启动首屏必经」的那一批，正对应 ISSUE 期望的「启动关键 chunk 分组」。
 * 按 manifest 声明取、不按名字匹配：名字一变（内容哈希）声明仍对，判据不会静默读空。
 *
 * 边界：只认 `static/chunks/` 下的 `.js`，与总量判据同一测量面；manifest 缺失 / 键缺失 /
 * 文件读取失败都回「读不出」，**不猜、不拿总量冒充分组**。读不出是读数的一档，不是红。
 */
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

/** 仓库根（与 check-bundle-budget.cjs 同定位方式：脚本在 scripts/gates 下）。 */
const ROOT = path.resolve(__dirname, "../..");
const MANIFEST = path.join(ROOT, ".next", "build-manifest.json");

/**
 * 从 manifest 里取启动关键 chunk 的相对路径列表（`static/chunks/...`）。
 *
 * @param {unknown} manifest
 * @returns {string[]}
 */
function startupChunkPaths(manifest) {
  if (typeof manifest !== "object" || manifest === null) {
    return [];
  }
  /* 用 in 守卫逐字段读，不做整体类型断言（oxlint 的 no-unsafe-type-assertion）。 */
  const m = manifest;
  const groups = [
    "rootMainFiles" in m ? m.rootMainFiles : undefined,
    "polyfillFiles" in m ? m.polyfillFiles : undefined,
  ];
  /** @type {string[]} */
  const out = [];
  for (const group of groups) {
    if (!Array.isArray(group)) {
      continue;
    }
    for (const item of group) {
      if (
        typeof item === "string" &&
        item.startsWith("static/chunks/") &&
        item.endsWith(".js") &&
        !out.includes(item)
      ) {
        out.push(item);
      }
    }
  }
  return out;
}

/**
 * 量一组 chunk：文件数 + raw + gzip。任一文件读不到 ⇒ 整组判「读不出」（返回 null），
 * 不静默少算一个 —— 少算会让读数看着比真实启动体积小，正是分组读数最坏的失效形态。
 *
 * @param {string[]} relPaths
 * @returns {{files:number, raw:number, gzip:number}|null}
 */
function measureGroup(relPaths) {
  if (relPaths.length === 0) {
    return null;
  }
  let raw = 0;
  let gzip = 0;
  for (const rel of relPaths) {
    const abs = path.join(ROOT, ".next", rel);
    if (!fs.existsSync(abs)) {
      return null;
    }
    const buf = fs.readFileSync(abs);
    raw += buf.length;
    gzip += zlib.gzipSync(buf).length;
  }
  return { files: relPaths.length, raw, gzip };
}

/**
 * 读启动关键 chunk 分组的读数（纯函数式：manifest 路径可注入，便于测试夹具）。
 *
 * 三态：
 *   · `ok`    —— manifest 与 chunk 都在，给出分组读数；
 *   · `empty` —— manifest 在但两组键都为空（构建形态变了 / 旧 Next），读不出，别猜；
 *   · `missing` —— manifest 不存在 / 解析失败 / chunk 读不到，读不出。
 *
 * @param {{manifestPath?: string}} [opts]
 * @returns {{state:"ok"|"empty"|"missing", note:string, group:{files:number,raw:number,gzip:number}|null, chunks:string[]}}
 */
function readStartupGroup(opts = {}) {
  const manifestPath = opts.manifestPath ?? MANIFEST;
  if (!fs.existsSync(manifestPath)) {
    return {
      state: "missing",
      note: "build-manifest.json 不存在（还没跑过 next build / 构建形态变了）",
      group: null,
      chunks: [],
    };
  }
  /** @type {unknown} */
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch {
    return {
      state: "missing",
      note: "build-manifest.json 解析失败（不是合法 JSON）",
      group: null,
      chunks: [],
    };
  }
  const chunks = startupChunkPaths(manifest);
  if (chunks.length === 0) {
    return {
      state: "empty",
      note: "manifest 里 rootMainFiles / polyfillFiles 都为空或缺失 —— 认不出启动关键组，不拿总量冒充",
      group: null,
      chunks: [],
    };
  }
  const group = measureGroup(chunks);
  if (!group) {
    return {
      state: "missing",
      note: "manifest 声明的启动 chunk 有文件读不到 —— 读数不完整，不猜、不按半个组报",
      group: null,
      chunks,
    };
  }
  return { state: "ok", note: "", group, chunks };
}

module.exports = { readStartupGroup, startupChunkPaths, measureGroup, MANIFEST };

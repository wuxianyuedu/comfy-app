// @ts-nocheck -- 结构判据扫描分片：由 check-file-structure.cjs 静态 require，本身不判成败
/**
 * `check-file-structure.cjs` 的扫描分片（R7/R8/R9/R11）：只收集问题与消失条目，
 * 不自己退出、不判成败，由主文件汇总进 `problems` / `vanished`。
 */
const fs = require("node:fs");
const path = require("node:path");

const { readBytesForScan, readdirForScan } = require("./gate-scan-read.cjs");
const {
  FORBIDDEN_SCRIPT_EXT,
  BOM_REQUIRED_DIRS,
  NON_ASCII,
  SCAN_EXCLUDED,
} = require("./file-structure-rules.cjs");

/** R7/R8:仓库内 Windows 脚本入口扫描。 */
function scanScriptEntries() {
  const problems = [];
  let vanished = 0;
  (function walkScripts(dir) {
    const entries = readdirForScan(dir);
    if (entries === null) {
      vanished++;
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name).split(path.sep).join("/");
      const rel = p.startsWith("./") ? p.slice(2) : p;
      if (e.isDirectory()) {
        if (SCAN_EXCLUDED.some((d) => rel === d.slice(0, -1) || rel.startsWith(d))) {
          continue;
        }
        walkScripts(p);
        continue;
      }
      if (FORBIDDEN_SCRIPT_EXT.test(e.name)) {
        problems.push(`R7 Windows 入口须 .ps1(禁用 .bat/.cmd/.vbs):${rel}`);
        continue;
      }
      if (!e.name.toLowerCase().endsWith(".ps1")) {
        continue;
      }
      if (!BOM_REQUIRED_DIRS.some((d) => rel.startsWith(d))) {
        continue;
      }
      /* BOM 判据要的是**字节**,走共用件的字节版(读不到 = 条目在遍历途中消失,
       * 那个文件已不存在,不可能是一份「缺 BOM 的现役脚本」)。 */
      const buf = readBytesForScan(p);
      if (buf === null) {
        vanished++;
        continue;
      }
      if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
        continue;
      }
      // 无 BOM:只有含非 ASCII 字符(中文提示)的脚本才会被 PS5.1 按 GBK 误解码
      if (NON_ASCII.test(buf.toString("utf8"))) {
        problems.push(`R8 含中文的 .ps1 须以 UTF-8 BOM 保存(否则 PS5.1 按 GBK 解码):${rel}`);
      }
    }
  })(".");
  return { problems, vanished };
}

/** R11:Next 16 起 middleware 必须叫 proxy,且不得静默丢失。 */
function checkProxyConvention() {
  const problems = [];
  const proxyPath = "src/proxy.ts";
  /* 负向判据：旧约定文件应当不存在，路径按段拼出以免被「字面量必须存在」的判据误判。 */
  const legacyPath = ["src", "middleware.ts"].join("/");
  if (!fs.existsSync(proxyPath)) {
    problems.push(`R11 缺少 Next 16 代理约定文件:${proxyPath}(middleware 已废弃,勿删除本文件)`);
  }
  if (fs.existsSync(legacyPath)) {
    problems.push(`R11 middleware 约定名已废弃(Next 16):${legacyPath} → 改名为 src/proxy.ts`);
  }
  return problems;
}

module.exports = { scanScriptEntries, checkProxyConvention };

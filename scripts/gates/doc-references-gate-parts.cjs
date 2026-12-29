const fs = require("node:fs");
const path = require("node:path");
const {
  ROOT,
  SCOPED_DOCS,
  SCOPED_DOC_DIRS,
  SCOPED_DOC_EXEMPTIONS,
  FACTS,
  readText,
  exists,
  extractDevHostPort,
  extractFallbackPorts,
} = require("../docs/doc-facts.cjs");
/** @type {string[]} */
const problems = [];
// 代理自动加载的唯一导航文件（AGENTS 硬规则 15 前置阅读的第一站）。
// 与 docs/** 不同：它不含 {{占位符}}、也不进 render-doc-placeholders 的生成面；
// 台账命令口径守卫（C4）与 checkAgentsMdDrift（C1/C2/C3）都以它为判据对象。
const AGENTS_MD_PATH = "AGENTS.md";

function checkFactKeysMatchDocs() {
  if (!exists("docs/reference-facts.md")) {
    problems.push("缺少 docs/reference-facts.md 登记表");
    return;
  }
  const md = readText("docs/reference-facts.md");
  for (const f of FACTS) {
    if (!md.includes(f.key)) {
      problems.push(`登记表缺少事实 key：${f.key}`);
    }
  }
  const mdKeys = [...md.matchAll(/\| `(?<key>[a-z][a-z0-9_.]+)` \|/g)].map(
    (m) => m.groups?.["key"],
  );
  for (const k of mdKeys) {
    if (!FACTS.some((f) => f.key === k)) {
      problems.push(`登记表有多余/脚本未支持 key：${k}`);
    }
  }
}

/* ── 校验范围守卫（相关记录）─────────────────────────────────────────
 * 目的：让「新增规范文档忘了登记 → 静默不校验」这件事变成硬错误。
 *
 * 判定：遍历 SCOPED_DOC_DIRS 下的每个 .md，
 *   - 在 SCOPED_DOCS 里 → 正常校验；
 *   - 在 SCOPED_DOC_EXEMPTIONS 里 → 跳过（但必须附了理由）；
 *   - 两者都不在 → 报错，提示「登记进 SCOPED_DOCS」或「写进豁免名单并附理由」。
 * 同时校验豁免名单本身：理由为空、或指向不存在的文件 → 也算问题（防止名单
 * 变成张贴过期条目的垃圾桶）。
 */
function checkScopeCoverage() {
  const scoped = new Set(SCOPED_DOCS);
  for (const dir of SCOPED_DOC_DIRS) {
    const absDir = path.join(ROOT, dir);
    if (!fs.existsSync(absDir)) {
      problems.push(`校验范围守卫：目录不存在 ${dir}（SCOPED_DOC_DIRS 需与仓库结构一致）`);
      continue;
    }
    const walk = (/** @type {string} */ abs) => {
      for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
        const full = path.join(abs, entry.name);
        if (entry.isDirectory()) {
          walk(full);
          continue;
        }
        if (!entry.name.endsWith(".md")) {
          continue;
        }
        const rel = path.relative(ROOT, full).split(path.sep).join("/");
        if (scoped.has(rel) || rel in SCOPED_DOC_EXEMPTIONS) {
          continue;
        }
        problems.push(
          `校验范围守卫：${rel} 既未登记进 SCOPED_DOCS、也不在豁免名单里——` +
            `新增规范文档必须二选一（登记则参与校验；豁免则须在 scripts/docs/doc-facts.cjs 的 ` +
            `SCOPED_DOC_EXEMPTIONS 里写明理由），不允许静默跳过。见 docs/reference-facts.md §3。`,
        );
      }
    };
    walk(absDir);
  }
  for (const [rel, reason] of Object.entries(SCOPED_DOC_EXEMPTIONS)) {
    if (!reason.trim()) {
      problems.push(`校验范围守卫：豁免名单条目 ${rel} 没有写理由（豁免必须可核验）`);
    }
    if (!exists(rel)) {
      problems.push(`校验范围守卫：豁免名单条目 ${rel} 指向的文件不存在——过期条目应删除`);
    }
  }
}

function bareValueOccurs(/** @type {string} */ text, /** @type {string} */ value) {
  const escaped = value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  return new RegExp(`(?<![\\w.-])${escaped}(?![\\w.-])`, "g").test(text);
}

function extractDocHostPorts(/** @type {string} */ text) {
  const ports = new Set();
  const re = /(?:localhost|127\.0\.0\.1):(?<port>\d+)/g;
  let m;
  while ((m = re.exec(text))) {
    ports.add(Number(m.groups?.["port"]));
  }
  return [...ports];
}

function checkVerify(
  /** @type {string} */ text,
  /** @type {string} */ docPath,
  /** @type {any} */ f,
) {
  const kind = f.key;
  try {
    if (kind === "dev.host") {
      return;
    } // host 双形态等价
    if (kind === "dev.port.derived") {
      // 解析链（`pnpm dev` / `pnpm start`：.env → 检出路径推导 → 兜底 3100）的端口。
      // 描述 pnpm dev 语境的文档必须写**本检出真实推导值**，写静态 devUrl 值（兜底
      // 3100）会让人照着打开一个没人监听的端口 = ERR_CONNECTION_REFUSED（相关记录）。
      const derivedPort = String(f.extract());
      const docPorts = extractDocHostPorts(text);
      if (!docPorts.length) {
        return;
      } // 本文档没写具体地址，跳过
      if (!docPorts.map(String).includes(derivedPort)) {
        problems.push(
          `[${docPath}] 文档 dev 地址端口 ${docPorts.join(" / ")} 未包含本检出按路径推导的端口 ${derivedPort}` +
            `（pnpm dev / pnpm start 的实际监听端口，见 scripts/app-port.mjs）。` +
            `照文档地址打开会 ERR_CONNECTION_REFUSED；请改为 ${derivedPort} 或写成「解析值」而非固定数字。`,
        );
      }
      return;
    }
    if (kind === "dev.port" || kind === "dev.port.fallback") {
      const { port } = extractDevHostPort();
      const candidates = extractFallbackPorts().map(Number);
      const allowed = new Set([port, ...candidates]);
      const docPorts = extractDocHostPorts(text);
      if (!docPorts.length) {
        return;
      }
      const hasDevFam = docPorts.some((p) => allowed.has(p));
      if (hasDevFam && !docPorts.includes(port)) {
        problems.push(
          `[${docPath}] 文档 dev 地址端口 ${docPorts.filter((p) => allowed.has(p)).join(" / ")} 未包含权威主端口 ${port}。请核对端口是否变更。`,
        );
      }
    }
    if (kind === "mcp.http.port") {
      // 仅当文档确实出现了 MCP 端口时才核对一致性；MCP 与 dev 端口族碰撞会
      // 让端口清理/监听检测把 MCP 误判成 dev server 实例——这是该 fact 的防回归点。
      const mcpPort = Number(f.extract());
      const docPorts = extractDocHostPorts(text);
      if (!docPorts.includes(mcpPort)) {
        return;
      } // 本文档未引用 MCP 端口，跳过
      const { port } = extractDevHostPort();
      const candidates = extractFallbackPorts().map(Number);
      const devFam = new Set([port, ...candidates]);
      if (devFam.has(mcpPort)) {
        problems.push(
          `[${docPath}] MCP HTTP 端口 ${mcpPort} 与 dev 端口族 ${[port, ...candidates].join("/")} 冲突，会将 MCP 监听误判成 dev server。请为 MCP 换独立端口。`,
        );
      }
    }
  } catch (error) {
    problems.push(
      `[${docPath}] 无法核对 ${f.key}（${error instanceof Error ? error.message : String(error)}）`,
    );
  }
}

/* ── 台账命令口径守卫（AGENTS 硬规则 1 / §8.4 事实性漂移专项）──────────
 * 目的：让「台账里写着 npm run / npx，而项目只用 pnpm」这件事变成硬错误。
 *
 * 为什么单列一条：AGENTS 硬规则 1「包管理只用 pnpm，禁止 npx / npm run」，
 * 但文档里的命令不会编译、不会报错，只会静静过期——复核时就得靠人肉逐行读。
 * 台账（guides/ 下的清单/指南类文档）被反复引用为「怎么做」的依据，
 * 过期命令会直接误导执行者（历史上 PRODUCTION-GAPS.md 就写过 npm run test:e2e）。
 *
 * 豁免：允许**描述性引用**——即明确写出「原记录写作 npm 形式」「一律改为 pnpm」
 * 这类说明当前规则的上下文。判据：该行同时出现纠正词（改为/修正/pnpm/禁止/违反）
 * 即视为说明而非可执行命令。
 */
const NPM_CMD_RE = /(?:^|[\s`(（])(?:npm\s+run|npx)\b/;

const NPM_CMD_EXPLAIN_RE = /改为|修正|修正为|pnpm|禁止|违反|原记录|不要用|应使用/;

function checkLedgerCommands() {
  // AGENTS.md 是**代理自动加载**的仓库根导航文件，历史上「npm run test:e2e」这类
  // 硬规则 1 的违反最容易出现在这里；但它不含 {{占位符}}、不进 render-doc-placeholders
  // 的生成面，所以刻意不塞进 SCOPED_DOCS——在这里显式并入遍历集合。
  const ledgerDocs = [AGENTS_MD_PATH, ...SCOPED_DOCS];
  for (const doc of ledgerDocs) {
    if (!exists(doc)) {
      continue;
    }
    const lines = readText(doc).split("\n");
    lines.forEach((line, i) => {
      if (!NPM_CMD_RE.test(line)) {
        return;
      }
      if (NPM_CMD_EXPLAIN_RE.test(line)) {
        return;
      } // 说明性引用，放行
      problems.push(
        `[${doc}:${i + 1}] 出现 npm/npx 命令（AGENTS 硬规则 1「包管理只用 pnpm」）。` +
          `请改为 pnpm（如 npm run test → pnpm test）；若是在描述该规则本身，` +
          `补上「改为/修正/pnpm」等纠正词以标明是说明而非可执行命令。`,
      );
    });
  }
}

/**
 * 用户面文档里不许出现「本仓生产运行时不存在的驱动」的**可执行命令形状**（相关记录）。
 *
 * 为什么要这一条：`docs/guide-database-backup.md` 从第 10 行起教的是
 * `require('better-sqlite3')` 的在线 `backup()` 与 `pragma('integrity_check')`，
 * 而 **`better-sqlite3` 是 `devDependencies`**（只给测试基建）——开发机碰巧能跑，
 * 桌包用户与 standalone 运行期根本没有这个包。照指南敲就是 `MODULE_NOT_FOUND`，
 * 而那条路径动的正是**用户数据**（备份 / 恢复）。机制早已换成 `VACUUM INTO`
 * （`scripts/db/db-backup-core.mjs` 有一节标题就问这件事），台账（PRODUCTION-GAPS D6）、
 * 核心实现、以及「`src/lib/db-backup/backup.ts` 里不许出现那三个字样」的断言都改了，
 * **唯一没跟上的是给用户看的那一页** —— 所以这条判据的对象是「读者面」，
 * 与 §13.5.17 给 doc:check 定的那一档同源。
 *
 * 判据刻意**只认命令形状**（`require(…)` / `from …`），不认名字：
 * 规范里大量正当句子在讲「当年为什么换掉它」（§6.1 那一族、D6、`allowBuilds` 为何显式
 * `false`），按名字判就误报一片 —— 而误报的判据活不过一次评审（硬规则 24 末句）。
 * 真正害人的是能被复制粘贴执行的那一行。
 *
 * 遍历面 = **会被照着敲**的那几份：`README.md`、`docs/README.md`、`AGENTS.md`、
 * `docs/guide-*.md`、`docs/guides/*.md`。**不含 `docs/standards/**`**：那一层要记换型
 * 历史，句子会逐字引用旧 API 的形状。豁免与上面那条「npm/npx」同口径 —— 同一行带
 * 纠正词（没有 / 不存在 / 改为 / devDependencies …）视为说明而非命令。
 */
const RUNTIME_ABSENT_DRIVER_CMD_RE =
  /require\(\s*["']better-sqlite3["']\s*\)|from\s+["']better-sqlite3["']/;

const RUNTIME_ABSENT_DRIVER_EXPLAIN_RE =
  /不要|别再|没有|不存在|禁止|改为|修正|曾用|曾是|历史上|不再|说明|devDependencies|测试基建|为什么/;

/** 用户面文档集合（`docs/guide-*.md` 与 `docs/guides/*.md` 由磁盘现算，不抄名单）。 */
function userFacingDocs() {
  const out = ["README.md", "docs/README.md", AGENTS_MD_PATH];
  const collect = (/** @type {string} */ dir, /** @type {string} */ prefix) => {
    const abs = path.join(ROOT, dir);
    if (!exists(dir)) {
      return;
    }
    for (const name of fs.readdirSync(abs).sort()) {
      if (name.endsWith(".md") && name.startsWith(prefix)) {
        out.push(`${dir}${name}`);
      }
    }
  };
  collect("docs/", "guide-");
  collect("docs/guides/", "");
  return out;
}

function checkRuntimeAbsentDriverCommands() {
  for (const doc of userFacingDocs()) {
    if (!exists(doc)) {
      continue;
    }
    const lines = readText(doc).split("\n");
    lines.forEach((line, i) => {
      if (!RUNTIME_ABSENT_DRIVER_CMD_RE.test(line)) {
        return;
      }
      if (RUNTIME_ABSENT_DRIVER_EXPLAIN_RE.test(line)) {
        return;
      }
      problems.push(
        `[${doc}:${i + 1}] 出现 \`better-sqlite3\` 的可执行命令形状 —— 它是 ` +
          `devDependencies（只给测试基建），**生产运行时与桌包里没有这个包**，照抄就是 ` +
          "`MODULE_NOT_FOUND`，而备份 / 恢复这条路径动的是用户数据（相关记录）。" +
          "改用运行时真在场的出口：`pnpm db:backup`（或裸 node 跑 " +
          "`node scripts/db/db-backup.mjs`）、`node:sqlite` 的手工命令；" +
          "若这句是在讲「别用它的理由」，补上「没有 / 不存在 / 改为 / devDependencies」" +
          "等说明词以标明是说明而非可执行命令。",
      );
    });
  }
}

function shouldApplyFactToDoc(/** @type {any} */ f, /** @type {string} */ docPath) {
  // onlyDocs：事实的主适用文档组（未命中即跳过）；otherDocs：额外适用文档，
  // 与主文档组取并集（同一值在另一篇文档里以别的形态出现时用，见 doc-facts.cjs）。
  if (f.onlyDocs && !f.onlyDocs.includes(docPath) && !(f.otherDocs ?? []).includes(docPath)) {
    return false;
  }
  if (f.excludeDocs?.includes(docPath)) {
    return false;
  }
  return true;
}

function checkDoc(/** @type {string} */ docPath) {
  if (!exists(docPath)) {
    problems.push(`试点文档不存在：${docPath}`);
    return;
  }
  const text = readText(docPath);
  for (const f of FACTS) {
    if (!shouldApplyFactToDoc(f, docPath)) {
      continue;
    } // 事实声明了适用文档范围，未命中则跳过
    if (f.kind === "placeholder") {
      let realValue;
      try {
        if (typeof f.extract !== "function") {
          problems.push(`[${docPath}] 无法提取 ${f.key}（extract 不是函数）`);
          continue;
        }
        realValue = f.extract();
      } catch (error) {
        problems.push(
          `[${docPath}] 无法提取 ${f.key}（${error instanceof Error ? error.message : String(error)}）`,
        );
        continue;
      }
      const vals = Array.isArray(realValue) ? realValue : [realValue];
      for (const rv of vals) {
        if (!rv) {
          continue;
        }
        if (typeof rv === "string" && bareValueOccurs(text, rv)) {
          problems.push(
            `[${docPath}] 发现裸值 "${rv}"（对应 ${f.key}，应改用占位符 ${f.placeholder}）。见 docs/reference-facts.md。`,
          );
        }
      }
    } else if (f.kind === "verify") {
      checkVerify(text, docPath, f);
    }
  }
}

function checkPaths() {
  for (const f of FACTS) {
    if (f.kind === "path" && typeof f.source === "string" && !exists(f.source)) {
      problems.push(`路径引用失效：${f.source}（key ${f.key}）。请核对登记表`);
    }
  }
}

/* ── 计数类事实（相关记录）────────────────────────────────────────────
 * 口径：文档**保留直观数字**（「17 个功能域」这种最可读的形态），脚本从权威源
 * 现场提取计数并核对 —— 与 `dev.port` 那族「直观值核对类」同一条思路。
 *
 * 为什么单独走一条路（不走 `checkDoc`）：这一族事实的适用文档**不在 SCOPED_DOCS 里**
 * （`docs/README.md` 是文档体系总览，刻意不进校验面），而 `checkDoc` 会把**别的**
 * 事实（端口族 / 路径存在性）也套到那篇文档上 —— 判据与事实的适用范围就此错位。
 * 所以这里按事实自己声明的 `onlyDocs` 单独遍历。
 *
 * 判据答两个问题：
 *   ① 文档写的数字 == 现场计数吗？（抄错了当场红）
 *   ② 文档还写着这个数字吗？（事实还在册、文档却不再写了 ⇒ 对不上的状态，同样红）
 */
function checkCounts(/** @type {string} */ docPath, /** @type {any} */ f) {
  if (!exists(docPath)) {
    problems.push(`[${docPath}] 计数事实 ${f.key} 指向的文档不存在`);
    return;
  }
  let live;
  try {
    if (typeof f.extract !== "function") {
      problems.push(`[${docPath}] 无法提取 ${f.key}（extract 不是函数）`);
      return;
    }
    live = Number(f.extract());
  } catch (error) {
    problems.push(
      `[${docPath}] 无法提取 ${f.key}（${error instanceof Error ? error.message : String(error)}）`,
    );
    return;
  }
  const found = [...readText(docPath).matchAll(f.pattern)].map((m) => Number(m.groups?.["count"]));
  if (!found.length) {
    problems.push(
      `[${docPath}] 找不到${f.label ?? f.key}的表述（现场是 ${live}）。` +
        `要么把数字写进文档，要么把这条事实从 scripts/docs/doc-facts.cjs 里撤下 —— ` +
        `不允许「文档不再写、事实还在册」这种对不上的状态。`,
    );
    return;
  }
  for (const v of found) {
    if (v === live) {
      continue;
    }
    problems.push(
      `[${docPath}] ${f.key}：文档写的 ${v} 与现场计数 ${live} 不一致` +
        `（权威源：docs/product/feature-catalog.md 的分域需求总表）。` +
        `请按现场数字改文档，或核对总表本身。`,
    );
  }
}

module.exports = {
  problems,
  AGENTS_MD_PATH,
  checkFactKeysMatchDocs,
  checkScopeCoverage,
  bareValueOccurs,
  extractDocHostPorts,
  checkVerify,
  NPM_CMD_RE,
  NPM_CMD_EXPLAIN_RE,
  checkLedgerCommands,
  RUNTIME_ABSENT_DRIVER_CMD_RE,
  RUNTIME_ABSENT_DRIVER_EXPLAIN_RE,
  userFacingDocs,
  checkRuntimeAbsentDriverCommands,
  shouldApplyFactToDoc,
  checkDoc,
  checkPaths,
  checkCounts,
};

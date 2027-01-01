#!/usr/bin/env node
/**
 * check-doc-references.cjs — 文档引用一致性校验（pnpm doc:check）
 *
 * 解决 ISSUE #242「文档里的硬编码值/路径与代码脱钩，改动易遗漏」。
 * 核心思路（单一事实）：真实值只存在于源码/配置，本脚本运行时从权威源动态提取，
 * 再与文档比对。不依赖任何"手工登记值"。
 *
 * 校验模式：
 *   - kind 'placeholder'（文件名值，如 exe 名 / splash）：文档应使用占位符替代裸值；
 *     若文档出现裸值 → 报错引导改用占位符（防回潮）。占位符语义可读（见登记表 meaning）。
 *   - kind 'verify'（端口/地址）：文档保留直观原样（如 localhost:3100，可读性最佳），
 *     脚本提取文档里出现的 `host:port` 形态，与权威源当前端口族比对；不一致 → 报错。
 *   - kind 'path'：文档保留路径原文，脚本核对路径指向的文件确实存在。
 *   - kind 'count'（计数，如产品功能域数 / 需求条数）：文档保留直观数字，
 *     脚本从权威源现场提取计数并核对（ISSUE #3649；适用文档按事实自己的
 *     `onlyDocs` 单独遍历 —— 那几篇不在 SCOPED_DOCS 里）。
 *   - 台账命令口径：SCOPED_DOCS 里不得出现 npm run / npx 可执行命令
 *     （AGENTS 硬规则 1「只用 pnpm」；说明性引用需带纠正词，见 checkLedgerCommands）。
 *   - 门禁步骤引用口径：规范文档/索引里不得用「第 N 步」引用 pre-commit 或已删除的平台流水线，
 *     须写日志里打印的标签（ISSUE #1374；见 checkGateStepIndexRefs）。
 *   - 用户面命令口径：会被照着敲的那几份文档里不得出现「生产运行时不存在的驱动」的
 *     require / import 形状（`better-sqlite3` 是 devDependencies，桌包与 standalone 里
 *     根本没有 —— ISSUE #2580；见 checkRuntimeAbsentDriverCommands，
 *     口径与遍历面登记在 docs/reference-facts.md §3.8）。
 *
 * 接入方式：**由平台侧 `.cnb.yml` 调用**（`pnpm doc:check` 是同一条命令的手动入口）。
 *
 * 沿革（两次，别只读一半）：它**曾是「手动档」**，脚本此处旧写「不接 pre-commit（避免
 * 过度打扰提交）」—— 那个理由撑不住：实测 0.64s、零网络、纯本地文本，而 §13.5.4 把「不进钩子」
 * 的依据记在网络与耗时上（`dependencyAudit` 才是那一档）。真正的代价在别处：AGENTS 规定的必跑
 * 口令是 `pnpm doc:render`，而它只做「源 → 生成物」、不跑本校验，于是按规范走的人一路绿灯，
 * 存量要靠事后单独一刀清（`c4d414d5`）。于是 ISSUE #1371 把它**翻进钩子**。
 *
 * ISSUE #1975 又把它**从钩子挪到平台侧**：判据一字未改，改的是「值不值得占提交那一刻」——
 * 它判的是文档面的引用一致性，漂了的最坏后果是「有人照着一份错的文档去做」，
 * 挡不住任何一次代码回归；而平台侧（ISSUE #1959 起）已经能承接它。口径见规范 §13.5.17。
 * 人类可读映射见 docs/reference-facts.md；FACTS 与提取逻辑见 scripts/docs/doc-facts.cjs
 * （本脚本与 doc:render 共用，避免第二事实）。
 */
const { SCOPED_DOCS, FACTS, readText, exists } = require("../docs/doc-facts.cjs");
/* 「文档怎么引用门禁」那三条判据（不写第 N 步 / 不写步数 / §13.1 清单与钩子 D 组一致）
 * 搬去了同目录的 check-doc-gate-refs.cjs：它们与上面这一半判的不是一件事，
 * 而两半合住一份文件时越过了 §12.6 R5 的 900 行。 */
const {
  checkGateStepIndexRefs,
  checkGateStepCounts,
  checkGateChecklistMatchesHook,
} = require("./check-doc-gate-refs.cjs");
/* 「规范里的数字条款要么点名在盘执行者、要么标仅评审并进清单」那一颗（规范 19 章 §19.2 第 5 条）。
 * 与上面那一半同样只往 `problems` 里 push，接入点仍在 `main()`。 */
const { checkClauseExecutors } = require("./doc-clause-executors.cjs");
/* 「产物路径布局」与「相对链接存在性」两条（各一章 §3.9 / §3.10）：
 * 与上面那一半判的不是一件事，合住一份文件会越过 §12.6 R5 的 900 行硬闸。 */
/* 三条同族判据（都是「文档侧的字面量 ⇄ 文件系统」）：产物路径布局、相对链接存在性、
 * 以及 `scripts/README.md` 目录导航对磁盘现状的覆盖 —— 第三条也是「有人照着文档做事，
 * 而文档早就不对了」那一族漂移。合住一份文件，判据拆件只在这两处 require。 */
const {
  checkArtifactLayoutFacts,
  checkRelativeDocLinks,
  checkScriptsReadmeCoverage,
} = require("./check-doc-layout-and-links.cjs");
/* 「Markdown 标题结构」那一颗（§3.11）：单篇一个 H1 / 同文不重复标题 / 治理索引类不跳级。
 * 同样只往 `problems` 里 push，接入点仍在 `main()`。 */
const { checkDocHeadingStructure } = require("./check-doc-heading-structure.cjs");
/* 「文档里的代码落点是不是还在树上」那一颗：判据面就是人工巡检 `pnpm doc:stale-scan`
 * 的分档（共用 `scripts/docs/doc-stale-scan-rows.mjs` 的 `scanDocRows`），只把
 * `verdict=stale` 那一档从「只出候选」升成硬判 —— 存量已清零，命中即红。
 * 同样只往 `problems` 里 push，接入点仍在 `main()`。 */
const { checkDocStalePaths } = require("./check-doc-stale-paths.cjs");
/* 「需求状态的单一事实源」那一颗（产品文档的词表封闭 / 同编号同状态 / §3 与 §2 同源）。
 * 与上面几颗同样只往 `problems` 里 push，接入点仍在 `main()`。 */
const { checkProductStatusConsistency } = require("./doc-product-status-consistency.cjs");
const {
  AGENTS_MD_PATH,
  checkCounts,
  checkDoc,
  checkFactKeysMatchDocs,
  checkLedgerCommands,
  checkPaths,
  checkRuntimeAbsentDriverCommands,
  checkScopeCoverage,
  problems,
} = require("./doc-references-gate-parts.cjs");

/* ── AGENTS.md ↔ standards 漂移守卫 ────────────────────────────────────
 * 目的：让「AGENTS.md 里复述的路径 / 文件 / 章节锚点与实际仓库状态脱钩」
 *      这件事变成硬错误。
 *
 * 起因（2026-09-20 那次评审抓到两处具体漂移，同型问题至今仍在攒）：
 *   - AGENTS.md 声称门禁在 CI 跑而 §13.5 已随 ISSUE #623 下线；
 *   - 硬规则 22 里 `src/lib/workflow-io-types.ts` 示例路径实际在 workflow/ 子目录；
 *   - 本次上线时首跑又抓到一处：硬规则 12 表格里 `scripts/start_tauri_launcher.py`
 *     已随 #784 移除（启动器进壳、`shell_launch.rs` 自编排），AGENTS.md 未同步。
 *
 * 这类问题的共性：**不是规范条款错了，而是 AGENTS.md 的复述落后于源码/规范**。
 * 现有 SCOPED_DOCS 覆盖 docs/standards/**、docs/guides/**，AGENTS.md 恰好是
 * 代理自动加载却不在校验范围里的唯一导航文件——它一旦被机器读进 context，
 * 里面的过期路径就会直接把代理误导到错误位置。
 *
 * 判据（与 AGENTS 硬规则 24「复用优先」一致，不新写独立门禁）：
 *   C1/C3：AGENTS.md 里出现的**仓库相对路径**（反引号内、或 markdown 链接目标）
 *          必须存在于文件系统。仅当路径以允许前缀（scripts/、src/、tests/、
 *          docs/、tools/、.githooks/、src-tauri/、changelog.d/、public/、e2e/）
 *          开头，或属于允许根配置文件白名单（package.json / README.md / 等）
 *          时才纳入核对；其他形态（通配 `**` / 占位符 `<x>` / range `01~18` /
 *          `§` 章节号 / 代码符号 / 简称文件名）自动跳过。
 *   C2：3 行窗口内同一 bullet 里同时出现 `docs/standards/NN-*.md` 与 `§NN.M`
 *       时，去目标 standards 文件里定位 `^#{1,6}\s+(§)?NN.M\b` 锚点。仅覆盖
 *       「文件 + 章节号双写、但 §号在该文件里不存在」这一种确定性缺陷。
 *       launch-and-build.md（无 NN 前缀）、跨文件同名编号（§9.5 同时属于
 *       standards/09 与 launch-and-build）都不进入 C2 的匹配面。
 *   C4：checkLedgerCommands 把 AGENTS.md 与 SCOPED_DOCS 合并遍历，防 npm/npx
 *       命令表述漂移（AGENTS.md 不进 SCOPED_DOCS——它没有 {{占位符}}，
 *       进 SCOPED_DOCS 会被 render-doc-placeholders 生成一份 docs/generated/AGENTS.md
 *       副本，反而误导读者）。
 *
 * 不覆盖：同章节号存在但内容语义漂移（比如 §13.5 标题仍在但表述从「CI 兜底」
 *         改成「按需召唤」）——这类属于 review/人读，机器只挡「找不到」。
 */
const AGENTS_PATH_PREFIXES = [
  "scripts/",
  "src/",
  "tests/",
  "docs/",
  "tools/",
  ".githooks/",
  "src-tauri/",
  "changelog.d/",
  "public/",
  "e2e/",
];
const AGENTS_ROOT_FILES = new Set([
  "AGENTS.md",
  "README.md",
  "CHANGELOG.md",
  "package.json",
  "pnpm-workspace.yaml",
  "next.config.js",
  "tsconfig.json",
  "vitest.config.ts",
  ".env.example",
  ".nvmrc",
  ".mcp.json",
  "db.sqlite",
]);

/* ── 运行期产物不该被要求存在（.gitignore 是判据，不靠人工记名单）────────
 * C1/C3 的语义是「AGENTS.md 里那个路径**指向的文件确实在仓库里**」。而
 * `db.sqlite` 这类是**运行期产物**：它被 `.gitignore` 忽略，任何干净检出
 * （CI / 新克隆 / 评审容器）都不存在，只有跑过 `pnpm db:push` 的开发机才有。
 * 把它登记进 AGENTS_ROOT_FILES 等于要求门禁恒红——实测 62283f41 加了这一项后
 * `pnpm doc:check` 一直报这一条，而「按提示去改 AGENTS.md」是错的：那句话本来就
 * 该提这个文件名（它讲的是「构建会把它复制进产物」，不是「仓库里有这个文件」）。
 *
 * 判据因此落在 `.gitignore` 上而不是「再列一份豁免名单」：被忽略 = 不进版本库 =
 * 不能要求存在。名单会漏、会随 .gitignore 漂移，.gitignore 不会。
 */
function gitignoredRootNames() {
  const gi = exists(".gitignore") ? readText(".gitignore") : "";
  const names = new Set();
  for (const raw of gi.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("!")) {
      continue;
    }
    // 只认「根级单名」形态（`db.sqlite` / `/db.sqlite`）：带斜杠的是子路径规则，
    // 与 AGENTS_ROOT_FILES（全是根级文件名）不同口径，别混进来。
    const name = line.replace(/^\//, "");
    if (name.includes("/")) {
      continue;
    }
    names.add(name);
  }
  return names;
}

/** `.gitignore` 里的根级单名集合（每次进程只算一次）。 */
const GITIGNORED_ROOT_NAMES = gitignoredRootNames();

/**
 * `.gitignore` 里的**目录形态**忽略规则（`docs/api/` / `/dist/` / `/src/generated/`）——
 * 归一后的仓库相对路径（`docs/api` / `dist` / `src/generated`）。
 *
 * 为什么根级单名那份不够（2026-10-23，ISSUE #2231 的连带）：`docs/api/` 进 `.gitignore`
 * 之后，AGENTS.md 里「产物落在 `docs/api/`」那句话在新克隆里指向一个**不存在**的目录
 * ⇒ `pnpm doc:check` 在 CI 上恒红，而「按提示去改 AGENTS.md」是错的 —— 那句话讲的是
 * 「产物落在哪」，不是「仓库里有这个目录」。旧实现只认根级**单名**（带斜杠的一律跳过），
 * 于是嵌套形态的运行期产物没有豁免：同一个洞，只是要等第一个嵌套形态出现。
 *
 * 只收**以 `/` 结尾**的规则（目录形态）且**不带通配**：带通配的（`start-tauri` 那一族，
 * 末尾是 `*` 而不是 `/`）匹配的是一族目录，收进来等于把一大片路径都豁免掉。
 *
 * @returns {string[]}
 */
function gitignoredDirPaths() {
  const gi = exists(".gitignore") ? readText(".gitignore") : "";
  const dirs = new Set();
  for (const raw of gi.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("!")) {
      continue;
    }
    if (!line.endsWith("/")) {
      continue;
    }
    const body = line.replace(/^\//, "").replace(/\/+$/, "");
    if (body === "") {
      continue;
    }
    if (/[*?[\]{}]/.test(body)) {
      continue;
    }
    dirs.add(body);
  }
  return [...dirs];
}

/** `.gitignore` 里的目录形态忽略规则（每次进程只算一次）。 */
const GITIGNORED_DIR_PATHS = gitignoredDirPaths();

/**
 * 这个路径是不是「运行期产物」（落在某个被 `.gitignore` 忽略的目录里）⇒
 * 不参与「文件必须存在」判定。
 *
 * 判的是「**等于**或**在它下面**」：目录形态的忽略规则覆盖的是整棵树。
 *
 * @param {string} p 仓库相对路径
 * @returns {boolean}
 */
function isRuntimeProductPath(p) {
  return GITIGNORED_DIR_PATHS.some((d) => p === d || p.startsWith(`${d}/`));
}

/** 把一段反引号内容或链接 URL 判成「仓库相对路径」→ 返回规范化后的相对路径；不是则返回 null。 */
/** @param {string} raw */
function looksLikeRepoPath(raw) {
  const p = raw.trim();
  if (!p) {
    return null;
  }
  // 通配、占位符、range、章节号、代码符号、URL、锚点、配置对、带参数的调用形态
  if (/[<>*~§()=\s]/.test(p)) {
    return null;
  }
  if (p.startsWith("#")) {
    return null;
  }
  if (/^[a-z]+:\/\//i.test(p)) {
    return null;
  }
  if (/^::?1$/.test(p) || /^[\d.]+$/.test(p)) {
    return null;
  } // ::1 或 IP
  const hasSlash = p.includes("/");
  if (!hasSlash) {
    return AGENTS_ROOT_FILES.has(p) ? p : null;
  }
  // 有斜杠：必须以允许前缀开头，避免误伤「简称文件名 / 抽象目录名」
  const allowed = AGENTS_PATH_PREFIXES.some((pre) => p.startsWith(pre));
  if (!allowed) {
    return null;
  }
  // 末尾斜杠表目录形态；去掉再交给 fs.existsSync
  const normalized = p.endsWith("/") ? p.slice(0, -1) : p;
  return normalized === "" ? null : normalized;
}

function checkAgentsMdPaths() {
  if (!exists(AGENTS_MD_PATH)) {
    problems.push(
      "AGENTS.md 漂移守卫：仓库根应存在 AGENTS.md（AGENTS 硬规则 15 前置阅读的第一站）",
    );
    return;
  }
  const text = readText(AGENTS_MD_PATH);
  const lines = text.split(/\r?\n/);
  const seen = new Set();
  lines.forEach((line, idx) => {
    const lineno = idx + 1;
    const candidates = [];
    for (const m of line.matchAll(/`(?<raw>[^`\n]+)`/g)) {
      candidates.push({ raw: m.groups?.["raw"] ?? "", source: "backtick" });
    }
    for (const m of line.matchAll(/\[[^\]]+\]\((?<target>[^)\s]+)\)/g)) {
      // 链接目标允许带 #fragment；只核对 fragment 之前的路径部分
      candidates.push({ raw: (m.groups?.["target"] ?? "").split("#")[0], source: "md-link" });
    }
    for (const c of candidates) {
      const p = looksLikeRepoPath(c.raw ?? "");
      if (!p) {
        continue;
      }
      // 运行期产物（被 .gitignore 忽略）不参与「文件必须存在」判定，见上节。
      // 两类都查：根级单名（`db.sqlite`）与**目录形态**的忽略规则（`docs/api/`）。
      if (GITIGNORED_ROOT_NAMES.has(p) || isRuntimeProductPath(p)) {
        continue;
      }
      const key = `${p}@L${lineno}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      if (!exists(p)) {
        problems.push(
          `[AGENTS.md:L${lineno}] 反引号路径 \`${c.raw}\` 在仓库中不存在。` +
            `若该文件已删除/移动，请同步更新 AGENTS.md（AGENTS 硬规则 15 / §12.5.3）；` +
            `若是历史决策记录（如「随 ISSUE #N 已下线」句式），请去掉反引号或改写成不带路径的表述。`,
        );
      }
    }
  });
}

function checkAgentsMdSectionAnchors() {
  if (!exists(AGENTS_MD_PATH)) {
    return;
  }
  const text = readText(AGENTS_MD_PATH);
  const lines = text.split(/\r?\n/);
  // 「3 行窗口」：把当前行、上一行、下一行拼成一段——覆盖「同 bullet 跨行、
  // 文件在头行、§号在后行」这种 AGENTS.md 里常见的写法（如「改 src/lib/**
  // → docs/standards/18-lib层规范.md ... 尤其 §18.4 三选一的唯一口径」）。
  const fileRe = /docs\/standards\/(?<num>\d+)-[^\s`)\]~]+\.md/g;
  const sectionRe = /§(?<section>\d+(?:\.\d+){0,3})/g;
  // 已报告过的 (path + §num) 组合，避免窗口重叠导致重复计数
  const reported = new Set();
  const targetCache = new Map();
  /** @param {string} rel */
  const readTarget = (rel) => {
    if (targetCache.has(rel)) {
      return targetCache.get(rel);
    }
    const content = exists(rel) ? readText(rel) : "";
    targetCache.set(rel, content);
    return content;
  };

  for (let i = 0; i < lines.length; i++) {
    const window = [lines[i - 1] ?? "", lines[i], lines[i + 1] ?? ""].join("\n");
    const files = [];
    let m;
    fileRe.lastIndex = 0;
    while ((m = fileRe.exec(window))) {
      files.push({ num: m.groups?.["num"], path: m[0] });
    }
    if (!files.length) {
      continue;
    }
    sectionRe.lastIndex = 0;
    while ((m = sectionRe.exec(window))) {
      const full = m.groups?.["section"] ?? ""; // 形如 "18" / "18.4" / "13.6.1"
      const major = full.split(".")[0];
      const target = files.find((f) => f.num === major);
      if (!target) {
        continue;
      } // 窗口里只有别的 standards 文件，跳过（避免误配）
      if (full === major) {
        continue;
      } // 单级 §N（如 §17）不校验——粒度太粗、易混淆
      if (!exists(target.path)) {
        continue;
      } // 文件本身缺失由 checkAgentsMdPaths 报，这里不重复
      const dedupKey = `${target.path}#${full}`;
      if (reported.has(dedupKey)) {
        continue;
      }
      const content = readTarget(target.path);
      const escaped = full.replaceAll(".", String.raw`\.`);
      const anchorRe = new RegExp(`^#{1,6}\\s+(?:§)?${escaped}(?:\\s|[^\\d]|$)`, "m");
      if (!anchorRe.test(content)) {
        reported.add(dedupKey);
        problems.push(
          `[AGENTS.md:L${i + 1}] 章节引用 \`§${full}\` 在 \`${target.path}\` 中未找到对应标题锚点。` +
            `请核对章节号是否写错、该章节是否被合并/重编号；若目标文件里的标题格式与 \`§${full}\` 有出入，` +
            `请统一到 standards 惯例（\`## ${full} ...\` 或 \`### ${full} ...\`）。`,
        );
      }
    }
  }
}

function checkAgentsMdDrift() {
  checkAgentsMdPaths();
  checkAgentsMdSectionAnchors();
}

function main() {
  checkFactKeysMatchDocs();
  checkScopeCoverage();
  checkLedgerCommands();
  checkRuntimeAbsentDriverCommands();
  checkGateStepIndexRefs(problems);
  checkGateStepCounts(problems);
  checkGateChecklistMatchesHook(problems);
  checkClauseExecutors(problems);
  checkArtifactLayoutFacts(problems);
  checkRelativeDocLinks(problems);
  checkScriptsReadmeCoverage(problems);
  checkDocHeadingStructure(problems);
  checkDocStalePaths(problems);
  checkProductStatusConsistency(problems);
  checkPaths();
  checkAgentsMdDrift();
  for (const doc of SCOPED_DOCS) {
    checkDoc(doc);
  }
  for (const f of FACTS) {
    if (f.kind !== "count") {
      continue;
    }
    for (const docPath of f.onlyDocs ?? []) {
      checkCounts(docPath, f);
    }
  }

  if (problems.length > 0) {
    console.error("\n[doc:check] 发现文档引用一致性问题：\n");
    for (const p of problems) {
      console.error(`  ✗ ${p}`);
    }
    console.error(`\n共 ${problems.length} 项。请对照 docs/reference-facts.md 更新文档。`);
    process.exit(1);
  }
  console.log("[doc:check] ✓ 文档引用与权威源一致。");
}

main();

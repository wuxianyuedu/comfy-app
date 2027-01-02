/**
 * doc-check-face.mjs —— `pnpm doc:check`（`scripts/gates/check-doc-references.cjs`）的**触发面**
 *
 * 谁在用：`scripts/devtools/verify-changed.mjs` 的 docs 档 —— 改动面碰到这份面才跑那一档，
 * 没碰到按面跳过（跳过不是判过，读数里逐字写着「按面未触及」）。
 *
 * ## 为什么必须是两面（而不是只有文档面）
 *
 * `doc:check` 判的是「文档里写的值 / 路径 / 命令 ⇄ 权威源」，它的**两面都读**：
 *   · 文档面（`DOC_FACE`）：`docs/**` / `README.md` / `AGENTS.md` / `CHANGELOG.md` /
 *     `docs/reference-facts.md` / `package.json` / `.githooks/pre-commit`。
 *   · 权威源面（`DOC_SOURCE_FACE`）：它从**源码与配置**现读的那几份 —— 只改这些就能
 *     把它判红（实测：给 `src/server/db/schema-workshop.ts` 加一张表 ⇒ 表计数事实
 *     `db.tables.count` 对不上、退 1；而文档一个字没动）。
 *
 * 面只收文档面时，那类改动在本地四档全绿、提交 / 平台被拦 —— 这一份把两面的**并集**
 * 交给调用方，其余口径（跳不跳、怎么退码）一字不动地在调用方。
 *
 * ## 为什么权威源面是声明式清单而不是从 FACTS 现算
 *
 * FACTS 的 `extract()` 内部各自 `readText(...)`，路径是闭包里的字面量，导不出来；
 * 要现算就得改 `scripts/docs/doc-facts.cjs` 给每条加 `sources`（那份文件已在 R5 推荐
 * 规模之上、按棘轮不得增长）。所以走 ISSUE 认的第二条路：**声明式清单 + 自带自测** ——
 * 就像 `scripts/gates/fixed-gate-input-faces.mjs` 的 `INPUT_FACES`：
 *   · 每条都是「它真读的那个路径」，不是「它大概关于什么」的宽面；
 *   · `tests/verify-changed.test.ts` 对**每一个模式**断言「至少命中一个被跟踪路径」
 *     （写错 / 改名后没跟着改的面当场红，不然它会静默不命中、日志上和「这次不需要跑」同形）。
 *
 * 新增一条：改 `DOC_SOURCE_FACE`，同批在用例里补断言（并核对 `check-doc-references.cjs`
 * 确实读它）。改判据读的面而不同批改这份清单 = 留一个「本地绿、提交被拦」的口。
 */
import { faceMatches } from "../gates/fixed-gate-input-faces.mjs";

/**
 * 「文档面」：`check-doc-references.cjs` 判的文档侧那几类文件 + 它自己的登记表。
 *
 * 为什么不是「改了 `docs/**` 就算」（口径见 `scripts/gates/check-doc-references.cjs`）：
 * 它判的既有 `SCOPED_DOCS`（`docs/standards/**`、`docs/guides/**`、`docs/product/**`），
 * 也有 `AGENTS.md` / `README.md` / `docs/README.md` / `docs/reference-facts.md` /
 * `CHANGELOG.md` 那几份根级入口，还有 `package.json`（`checkLedgerCommands` 与
 * 「哪条命令在哪跑」那几条对着它核）与 `.githooks/pre-commit`（§13.1 清单 ⇄ D 组
 * 逐条一致）。改这几份会把它弄红，漏掉哪一条就等于留一个「本地绿、提交被拦」的口。
 */
export const DOC_FACE = [
  "docs/**",
  "README.md",
  "AGENTS.md",
  "CHANGELOG.md",
  "docs/reference-facts.md",
  "package.json",
  ".githooks/pre-commit",
];

/**
 * 「权威源面」：`doc:check` 从**源码与配置**现读的那几面。
 *
 * 逐条对上 `scripts/docs/doc-facts.cjs` 的 FACTS（现读路径）与其余判据自己读的文件：
 *   · `src-tauri/tauri.conf.json`（`dev.host` / `dev.port` / `dev.port.fallback`）
 *   · `scripts/app-port.mjs`（`dev.port.derived` / `mcp.http.port`）
 *   · `src/lib/endpoints.ts`（`comfyui.port`）
 *   · `docs/product/feature-catalog.md`（`product.domains.count` / `product.requirements.count`）
 *   · `src/server/db/schema*.ts`（`db.tables.count` / `db.tables.business.count`，8 份名单在
 *     `extractSchemaTableCounts()` 里）
 *   · `src/lib/media/output-layout.ts` / `output-paths.ts`（`artifact.layout`）
 *   · `tools/scripts/start-shadcn-registry.ps1`（`registry.port`）
 *   · `.env.example`（与 devUrl 的端口交叉核对）、`package.json`（`app.version`，已在文档面）
 *   · `.gitignore`（`gitignoredRootNames` / `gitignoredDirPaths` 判「哪些根级名与目录形态
 *     可豁免存在性」）
 *   · `scripts/**`（`scripts/README.md` 的导航覆盖按**磁盘现算**：新增 / 删除一份脚本
 *     就能让它红；判据本体与拆件、`doc-facts*.cjs` 的改动也走这一条）
 */
export const DOC_SOURCE_FACE = [
  "src-tauri/tauri.conf.json",
  ".env.example",
  "scripts/app-port.mjs",
  "src/lib/endpoints.ts",
  "docs/product/feature-catalog.md",
  "src/server/db/schema*.ts",
  "src/lib/media/output-layout.ts",
  "src/lib/media/output-paths.ts",
  "tools/scripts/start-shadcn-registry.ps1",
  ".gitignore",
  "scripts/**",
];

/** `doc-reading-table.mjs --check` 的输入面：那张表本体 + 它的数据源（`AGENTS.md` 里那段是产物）。 */
export const READING_TABLE_FACE = [
  "AGENTS.md",
  "scripts/docs/doc-reading-map.mjs",
  "scripts/docs/doc-reading-table.mjs",
];

/**
 * `doc-lines.mjs --check` 的输入面：预算适用面（规范正文 + 产品规格）。
 * 只有改动面碰到这份面才需要判体量软预算（`verify:changed` 的 doc-lines 档）。
 */
export const DOC_LINES_FACE = ["docs/standards/**", "docs/product/**"];

/**
 * 改动面有没有碰到这份「面」。
 *
 * 匹配语义不另写一份：复用 `scripts/gates/fixed-gate-input-faces.mjs` 的 `faceMatches`
 * （与 `pnpm gates:which` / `doc-reading-map.mjs` 同一份 glob 口径）。
 *
 * @param {string[]} files 仓库相对路径
 * @param {readonly string[]} patterns
 * @returns {boolean}
 */
export function faceHits(files, patterns = DOC_FACE) {
  return files.some((rel) => patterns.some((p) => faceMatches(rel, p)));
}

/**
 * 改动面有没有碰到 `doc:check` 的**任一面**（文档面 ∪ 权威源面）。
 *
 * 两面都没动时 `doc:check` 的结论逐字相同 ⇒ 可以跳过；动了任一面就必须真跑。
 *
 * @param {string[]} files 仓库相对路径
 * @returns {boolean}
 */
export function docFaceHits(files) {
  return faceHits(files, DOC_FACE) || faceHits(files, DOC_SOURCE_FACE);
}

/**
 * 改动面有没有碰到规范正文（`doc-lines.mjs --check` 的输入面）。
 *
 * @param {string[]} files 仓库相对路径
 * @returns {boolean}
 */
export function docLinesFaceHits(files) {
  return faceHits(files, DOC_LINES_FACE);
}

#!/usr/bin/env node
/**
 * check-oxlint-zero-rules.mjs —— 「已清零 oxlint 规则集」回潮硬闸（ISSUE #3016；台账属 #2777）。
 *
 * 补的是这样一格：机械清零批（#2775 起）把一条条 oxlint 规则清到全仓 0 之后，
 * **没有任何东西在守** —— 下一批落地（#2917 一族）顺手就把同一形态带回来
 * （`unicorn/no-negated-condition` 在 #2977 清零后被 #3015 续清过一次、本单又清 14 处；
 * `perfectionist/sort-object-types` / `unicorn/numeric-separators-style` 由 #3037 续清）。
 * 「39 条已清零规则集」此前是人工复扫惯例、无在册清单；本单把它落成下面这份
 * ZERO_RULES（41 条 = 39 条全仓清零批 + #2776 的 eqeqeq / no-void），并配这条闸。
 *
 * **每清零一条新规则，就往 ZERO_RULES 加一行**（规则名 + 清零/续清的 issue 溯源）。
 * 判空三元的写法口径（`x === undefined ? 兜底 : 主路`，肯定侧在前）见规范 §13.5.32。
 * `typescript/no-unnecessary-type-arguments` 的「类型参数有默认值 ≠ 可交给空数组推断」
 * 例外（ISSUE #3441：`useEdgesState<Edge>([])` 省掉泛型会推成 `never[]`）也写在那里。
 * 清单只登记规则名，**不给这条规则加按调用点形状的豁免**：那要在探针里另写一套 AST
 * 扫描器，正是硬规则 24 末句与 `AGENTS.md`「不新造判据抓怪癖」明禁的形态。
 *
 * ## 判据形态（为什么不是「把规则加进根级 oxlint.config.ts」）
 *
 * 根级 config 是评估尺（awesomeness 预设全量），把它收成闸 = 把未清零的存量一次端上来，
 * 与「按规则分批清零」的节奏相反（§13.5.32 的 L1 空格）。所以这里走的是**探针形态**：
 * 每次运行现生成一份临时配置（extends 同一预设、categories 全关、只抬清单内规则为
 * error），全仓 `--type-aware` 扫一遍，按 `plugin(rule)` 诊断码过滤 —— 预设里仍开着
 * 的规则级条目（categories 关不掉那一族）不会混进判决。
 *
 * 预设 `rules` 表里已有条目的（取它的选项、只抬 severity 为 error）与没条目的
 * （直接 `"error"`）都支持；`eslint/no-void` 按 #2776 的清零口径固定带
 * `{ allowAsStatement: true }`（语句位 `void foo();` 本来就合法）。
 *
 * 刻意不做的事：不 `--fix`（闸只判不改）、不判清单外的规则（那归清污批的节奏）、
 * 不把 eqeqeq 的 159 处台账禁用当命中（oxlint 原生禁用指令过滤后读数自然为 0，
 * 新增 `== null` 必须带台账禁用措辞，见 #2776 碎片）。
 *
 * ## 用法与退出码（三态，与 `.githooks` / `base-check.mjs` 同口径）
 *
 *   node scripts/gates/check-oxlint-zero-rules.mjs              # 全仓判定（--type-aware）
 *   node scripts/gates/check-oxlint-zero-rules.mjs <路径…>      # 契约自测档：只扫给定路径
 *   node scripts/gates/check-oxlint-zero-rules.mjs --staged     # 提交前置快检：暂存面（语法级）
 *
 *   0 = 清单内规则 0 命中；1 = 有回潮（逐条列 `文件:行:列`）；2 = **没跑起来**
 *   （oxlint 起不来 / 输出不是 JSON / 全仓档一份文件都没扫到）——「没跑起来」
 *   排在红前面：环境不可信时红与绿都不构成结论。
 *   扫描后还会核对 `number_of_files` 与输入面份数：少扫一份就退 2（ISSUE #5578：
 *   输入面点名了文件却没真正进扫描时，「0 命中」是「没扫到」的 0，不许冒充绿）。
 *
 *   `--staged` 只取本次暂存的新增 / 修改 / 重命名文件：它不是全仓档的替代，而是把
 *   「新文件带回禁用形态」这一格提前到提交时拦。暂存面没有可扫文件时按输入面跳过；
 *   与路径参数互斥（同时给 = 用法错退 2）。**快检不挂 `--type-aware`**（ISSUE #4884：
 *   类型感知的 TS 程序启动在共享机上能到分钟级、把 D0 串行预算吃穿），类型级规则的
 *   全量判定仍由 D 组全仓档（推送前复算）与平台 `ci-heavy-gates.mjs` 承担。
 *
 *   带路径参数时同样不挂 `--type-aware`：自测夹具在仓外临时目录、没有 tsconfig 可挂；
 *   负控因此只选语法级规则（`unicorn/no-negated-condition`、`import/no-duplicates`、
 *   `react/jsx-boolean-value` —— 后两条把 import / react 族的「探针真的在扫」
 *   也钉进契约，ISSUE #3340），见 `tests/check-oxlint-zero-rules.test.ts`。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import awesomeness from "oxlint-config-awesomeness";

import { fullRulesetScopeOverrides } from "../lib/oxlint-full-ruleset-stock.mjs";
import { resolveBinEntryByName } from "../lib/package-bin-entry.mjs";
import { runGateStep } from "../launcher-core/shell.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");

/**
 * `--staged` 快检只扫这些可被 oxlint 解析的源码扩展名；git 返回的删除项已被
 * `--diff-filter=ACMR` 排除，这里再把锁文件 / 文档 / 资源等无关路径滤掉。
 * @type {Set<string>}
 */
const STAGED_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

/**
 * 已清零 oxlint 规则清单（本闸唯一登记面；新增 = 清零一条就往这里加一行）。
 * `issue` 记清零批与续清单的溯源；`options` 只在「清零时就不是预设默认选项」时写。
 * @type {{ rule: string, issue: string, options?: Record<string, unknown> }[]}
 */
const ZERO_RULES = [
  // ── #2775 机械批清零（39 条）────────────────────────────────────
  { rule: "unicorn/catch-error-name", issue: "#2775" },
  { rule: "typescript/no-confusing-void-expression", issue: "#2775；#2918 续清" },
  { rule: "typescript/prefer-optional-chain", issue: "#2775；#3012 续清" },
  { rule: "typescript/no-unnecessary-template-expression", issue: "#2775；#3015 续清" },
  { rule: "unicorn/no-negated-condition", issue: "#2775；#2977 清零形态 / #3015、#3016 续清" },
  { rule: "unicorn/prefer-import-meta-properties", issue: "#2775" },
  { rule: "unicorn/relative-url-style", issue: "#2775" },
  { rule: "unicorn/prefer-dom-node-append", issue: "#2775" },
  { rule: "unicorn/prefer-dom-node-dataset", issue: "#2775" },
  { rule: "typescript/no-unnecessary-type-arguments", issue: "#2775；#2933" },
  { rule: "eslint/no-else-return", issue: "#2775" },
  { rule: "unicorn/prefer-string-starts-ends-with", issue: "#2775" },
  { rule: "unicorn/no-useless-fallback-in-spread", issue: "#2775" },
  { rule: "unicorn/consistent-existence-index-check", issue: "#2775" },
  { rule: "import/newline-after-import", issue: "#2775" },
  { rule: "react/jsx-boolean-value", issue: "#2775" },
  { rule: "unicorn/prefer-node-protocol", issue: "#2775" },
  { rule: "unicorn/no-hex-escape", issue: "#2775" },
  { rule: "eslint/prefer-template", issue: "#2775" },
  { rule: "eslint/operator-assignment", issue: "#2775" },
  { rule: "eslint/object-shorthand", issue: "#2775" },
  { rule: "eslint/prefer-object-has-own", issue: "#2775" },
  { rule: "react/jsx-curly-brace-presence", issue: "#2775" },
  { rule: "import/no-duplicates", issue: "#2775" },
  { rule: "eslint/no-negated-condition", issue: "#2775" },
  { rule: "unicorn/prefer-spread", issue: "#2775" },
  { rule: "unicorn/prefer-string-replace-all", issue: "#2775" },
  { rule: "unicorn/prefer-at", issue: "#2775" },
  { rule: "unicorn/text-encoding-identifier-case", issue: "#2775" },
  { rule: "eslint/unicode-bom", issue: "#2775" },
  { rule: "typescript/no-import-type-side-effects", issue: "#2775" },
  { rule: "unicorn/prefer-number-properties", issue: "#2775" },
  { rule: "unicorn/prefer-string-raw", issue: "#2775" },
  { rule: "unicorn/switch-case-braces", issue: "#2775" },
  { rule: "unicorn/numeric-separators-style", issue: "#2775；#3037 续清" },
  { rule: "typescript/consistent-type-definitions", issue: "#2775" },
  { rule: "perfectionist/sort-jsx-props", issue: "#2775" },
  { rule: "perfectionist/sort-interfaces", issue: "#2775" },
  { rule: "perfectionist/sort-object-types", issue: "#2775；#3037 续清" },
  // ── #2776 清零（2 条，台账禁用形态见各自碎片）───────────────────
  { rule: "eslint/eqeqeq", issue: "#2776 / #2922（159 处 `== null` 台账禁用）" },
  {
    rule: "eslint/no-void",
    issue: "#2776 / #2923（110 处台账禁用）",
    options: { allowAsStatement: true },
  },
  // ── 「全规则档」A 批清零（7 条，#6444；台账 §4.5 的第一小块）──────────
  // 这 7 条是 35 条有存量规则里「纯语法、不动行为」的那一组：清完规则仍开在
  // `oxlint-full-ruleset-stock.mjs` 的 `rules:` 上判新代码，回潮在这里当场红。
  { rule: "no-implicit-coercion", issue: "#6444（A 批：1 处）", options: { allow: ["!!"] } },
  { rule: "import/export", issue: "#6444（A 批：2 处 / 1 份）" },
  { rule: "default-case", issue: "#6444（A 批：6 处 / 5 份）" },
  { rule: "react/button-has-type", issue: "#6444（A 批：19 处 / 8 份）" },
  { rule: "no-script-url", issue: "#6444（A 批：12 处 / 7 份，全是测试夹具的逐行禁用）" },
  { rule: "typescript/no-invalid-void-type", issue: "#6444（A 批：4 处 / 3 份）" },
  { rule: "unicorn/no-document-cookie", issue: "#6444（A 批：4 处 / 3 份）" },
  // ── 「全规则档」A 批第二块（5 条，#6444）：本批的形态与理由见台账 §4.2 的进度段。
  { rule: "no-param-reassign", issue: "#6444（A 批二：18 处 / 6 份，全部真改写）" },
  { rule: "react/no-danger", issue: "#6444（A 批二：3 处收成 ui/trusted-html 一处台账禁用）" },
  { rule: "no-eval", issue: "#6444（A 批二：4 处收成 tests/helpers/page-script 一处台账禁用）" },
  { rule: "react/no-clone-element", issue: "#6444（A 批二：2 处台账禁用，理由写在调用点）" },
  { rule: "react/globals", issue: "#6444（A 批二：9 处台账禁用，测试探针形态）" },
  // ── 「全规则档」A 批第四块（2 条，#6444）：Compiler 语义，零台账禁用。
  { rule: "react/purity", issue: "#6444（A 批四：3 处，渲染期不纯调用改挂载时取 / 提交后写）" },
  { rule: "react/immutability", issue: "#6444（A 批四：9 处，改「渲染期只读 + 提交后写」）" },
  // ── #6444「全规则档」A 批（断环 + 换应用内弹窗，2026-12-11）──────────
  { rule: "import/no-cycle", issue: "#6444（A 批：三处环各拆一个叶子模块）" },
  {
    rule: "eslint/no-alert",
    issue: "#6444（A 批：队列换成 ConfirmDialog / 输入弹窗，工具台换 <dialog>）",
  },
  // ── #6444「全规则档」A 批第六块（2026-12-11）：21 处改 exitCode / return，4 处留台账禁用。
  {
    rule: "unicorn/no-process-exit",
    issue: "#6444（A 批六：21 处改 exitCode / return；4 处「必须当场退出」留台账禁用）",
  },
  // ── #6444「全规则档」A 批第七块（2026-12-11）：两个仓储文件按「一文件一类 + 入口转出」拆。
  {
    rule: "max-classes-per-file",
    issue:
      "#6444（A 批七：6 份全清 —— async-mutex / errors 拆件、两份测试替身、两个仓储拆成 5+2 份）",
  },
  // ── #6444「全规则档」B 批（2026-12-14）：`typescript/promise-function-async` 整件清零。
  // 口径沿用预设 `checkArrowFunctions: false`（只查函数声明 / 表达式 / 方法）：117 处里 113 处
  // 直接补 `async`；三个 `layout.tsx` 与 `ErrorBoundary.render` 返回 `ReactNode`（React 19 含
  // `Promise<ReactNode>` 一支）→ 显式收窄返回类型；`refreshComfyQueue` 要按**对象身份**复用并发
  // 请求（`async` 会另包新 Promise）→ 改箭头形态，正好不入检查面。
  { rule: "typescript/promise-function-async", issue: "#6444（B 批：117 处全清）" },
  // ── #6444「全规则档」B 批（2026-12-14）：两条尾巴规则清底（各剩 9 / 1 处）。
  // `no-dynamic-delete`：`delete obj[k]` 全部改 `omitKey()` 纯函数出口（setState updater 里不能用
  // `Reflect.deleteProperty` 裸调用语句，那会撞 `check-react-updater-purity`），非 updater 的局部
  // 变量直接用 `Reflect.deleteProperty`。
  { rule: "typescript/no-dynamic-delete", issue: "#6444（B 批：9 处全清）" },
  // `use-unknown-in-catch-callback-variable`：只剩 `scripts/dev-launcher.mjs` 一处 —— `.mjs` 里
  // 没法给 `.catch(cb)` 的参数注解 `unknown`，改 try/catch（catch 绑定天然是 unknown）。
  {
    rule: "typescript/use-unknown-in-catch-callback-variable",
    issue: "#6444（B 批：1 处全清，改 try/catch）",
  },
  // ── #6444「全规则档」B 批（2026-12-14）：`typescript/array-type` 整件清零。
  // 口径 `default: "generic"`（预设原值，闸沿用预设选项）：116 份 / 577 处 `T[]` → `Array<T>`，
  // 嵌套二维由 `--fix` 两轮收敛（内层先成 `Array<string>[]`、外层再包一层）。
  {
    rule: "typescript/array-type",
    issue: "#6444（B 批：577 处全清 — `--fix` 机械改写，tsc 零报错）",
  },
  // ── 「全规则档」B 批：`max-depth` 整件清零（阈值 `max: 4`，预设原值）。
  // 25 份 / 81 处全是 5~7 层嵌套：抽出 helper（逐条/逐片段扫描、流式读写、冲突诊断）
  // 或把嵌套 if 压成早退 / 三元，判据与文案逐字未改。
  { rule: "max-depth", issue: "全规则档 B 批：25 份 / 81 处全清", options: { max: 4 } },
  // ── 「全规则档」B 批：`typescript/no-unnecessary-condition` 整件清零。
  // 口径：`??` 左侧 TS 已证明非空 ⇒ 删死兜底（661 处，链式逐层收）；可选链按 TS 类型删多余
  // `?.`（129 处链接），外部数据/能力探测边界保留守卫 + 行内理由；恒真/恒假/类型无重叠/
  // 字面量比较/never 与 noUncheckedIndexedAccess 误报均保留运行期判据 + 行内禁用说明。
  {
    rule: "typescript/no-unnecessary-condition",
    issue:
      "全规则档 B 批：1395 处 / 522 份全清 — 死兜底与多余可选链删改、外部边界留守卫 + 行内理由",
  },
  // ── 「全规则档」B 批：`curly` 整件清零。
  // 8 份 / 32 处补花括号；触碰 R5 收缩棘轮与 infra 900 行硬闸的文件靠收束分支 / 去空行保持基线不增长。
  { rule: "curly", issue: "全规则档 B 批：8 份 / 32 处全清" },
  // ── 「全规则档」B 批：`no-underscore-dangle` 整件清零。
  // 内部 globalThis 槽与局部标识符去掉前后下划线；`_meta` / `_def` 等外部 wire 键改字符串下标访问。
  { rule: "no-underscore-dangle", issue: "全规则档 B 批：51 份 / 136 处全清" },
  // ── 「全规则档」B 批：`unicorn/filename-case` 整件清零。
  // R1 已强制 src 下 `.tsx` 组件文件 PascalCase，故本规则 ignore 追加 PascalCase `.tsx`；
  // 其余 15 份 `.ts` 与测试辅助文件改名 kebab-case 并同步引用。
  {
    rule: "unicorn/filename-case",
    issue: "全规则档 B 批：15 份改名 kebab-case；`.tsx` 组件命名归 R1",
    options: {
      case: "kebabCase",
      ignore: [String.raw`\[.*\]`, "^_.*", String.raw`^[A-Z].*\.tsx$`],
    },
  },
  // ── 「全规则档」B 批：`no-shadow` 整件清零。
  // 25 份 / 66 处：测试内局部重复声明与回调参数改写名（含动态 import 的重复解构去掉），
  // 全部只改名 / 删冗余解构，不改行为。
  { rule: "no-shadow", issue: "全规则档 B 批：25 份 / 66 处全清" },
  // ── 「全规则档」B 批：`typescript/no-non-null-assertion` 整件清零。
  // 测试类文件按全仓既有 check-non-null-assertions 口径豁免（文件类例外）；
  // 非测试源码剩余 4 份 / 6 处改守卫 / 行内理由。
  {
    rule: "typescript/no-non-null-assertion",
    issue: "全规则档 B 批：非测试源码 4 份 / 6 处全清（测试文件按既有口径豁免）",
  },
  // ── 「全规则档」B 批：`no-console` 整件清零。
  // 命令行脚本 / 工具 / 测试类文件按文件类豁免；src 内客户端与启动期 console 出口逐处写明理由，
  // 服务端路由改走 logger。
  {
    rule: "no-console",
    issue: "全规则档 B 批：src 内非测试源码逐处理由 / 服务端改 logger（CLI 与测试类按文件类豁免）",
  },
  // ── 「全规则档」B 批：`max-nested-callbacks` 整件清零。
  // 测试类文件按文件类豁免；生产源码 15 份 / 24 处抽成具名 helper 或改 for 循环降嵌套。
  {
    rule: "max-nested-callbacks",
    issue: "全规则档 B 批：生产源码 15 份 / 24 处全清（测试类按文件类豁免）",
    options: { max: 3 },
  },
  // ── 「全规则档」B 批：`typescript/no-var-requires` 整件清零。
  // CommonJS `.cjs` 按文件类豁免；7 份测试的 10 处 CJS 判据模块加载沿用 require 并补同口径台账禁用。
  {
    rule: "typescript/no-var-requires",
    issue: "全规则档 B 批：TS 测试 7 份 / 10 处加台账理由（CommonJS 按文件类豁免）",
  },
  // ── 「全规则档」B 批：`max-lines` 整件清零（测试类文件按文件类豁免）。
  // 生产存量 112 份以文件级行内禁用保留待拆件，规则对新增文件继续按 400 行判。
  {
    rule: "max-lines",
    issue: "全规则档 B 批：测试类按文件类豁免；生产存量 112 份行内禁用，新文件仍受 400 行约束",
    options: { max: 400, skipBlankLines: true, skipComments: true },
  },
  // ── 「全规则档」B 批：`react/function-component-definition` 整件清零。
  // 593 份 / 1041 处组件声明改箭头函数；前向引用按依赖顺序重排（74 处），
  // memo/forwardRef 内命名函数表达式补 34 处 displayName。
  {
    rule: "react/function-component-definition",
    issue: "全规则档 B 批：593 份 / 1041 处全清（重排 74 处 + displayName 34 处）",
    options: { namedComponents: "arrow-function", unnamedComponents: "arrow-function" },
  },
  // ── #6444「全规则档」A 批收官（2026-12-11）：只剩 `react/rule-suppression`
  {
    rule: "react/rule-suppression",
    issue: "#6444（A 批：20 处 exhaustive-deps 豁免全部改成补依赖 / 最新值 ref，零禁用）",
  },
];

/** 诊断码形如 `plugin(rule)`（实测 `unicorn(no-negated-condition)`），按它过滤。
 * @param {string} rule
 */
function diagnosticCode(rule) {
  const slash = rule.indexOf("/");
  return `${rule.slice(0, slash)}(${rule.slice(slash + 1)})`;
}

/**
 * 预设 `rules` 表里已有条目的保选项、只把 severity 抬成 error（categories 全关
 * 关不掉这种规则级条目，它们是预设作者的显式取舍）；清单自带 `options` 时**以清单为准**
 * （如 `unicorn/filename-case` 按 R1 组件命名约定追加 `.tsx` 忽略）；都没有时裸 error。
 *
 * 预设键名与清单键名**不同拼法**：预设写 `@typescript-eslint/x` 与裸 `x`（eslint 核
 * 心规则），清单按 oxlint 诊断码拼法写 `typescript/x` 与 `eslint/x`。查预设条目要走
 * 别名族 —— 漏了这一步的实测代价：`typescript/consistent-type-definitions` 查不到
 * 预设的 `["error","type"]`，回落成默认选项 `"interface"`，全仓 1138 处假回潮。
 * `"off"` 条目按「没条目」处理（闸的职责就是把已清零规则抬回 error）。
 * @param {string} rule
 * @param {Record<string, unknown> | undefined} options
 */
function toErrorEntry(rule, options) {
  if (options !== undefined) {
    return ["error", options];
  }
  const presetRules = /** @type {Record<string, unknown> | undefined} */ (awesomeness.rules);
  const slash = rule.indexOf("/");
  const plugin = rule.slice(0, slash);
  const name = rule.slice(slash + 1);
  const aliases =
    plugin === "typescript"
      ? [rule, `@typescript-eslint/${name}`]
      : plugin === "eslint"
        ? [rule, name]
        : [rule];
  for (const key of aliases) {
    const existing = presetRules === undefined ? undefined : presetRules[key];
    if (Array.isArray(existing)) {
      return ["error", ...existing.slice(1)];
    }
  }
  return "error";
}

function buildRulesObject() {
  /** @type {Record<string, unknown>} */
  const rules = {};
  for (const { rule, options } of ZERO_RULES) {
    rules[rule] = toErrorEntry(rule, options);
  }
  return rules;
}

/** 只保留 ZERO_RULES 已登记规则的文件类例外（与判决面同一份名单）。 */
function scopeOverridesForZeroRules() {
  return fullRulesetScopeOverrides
    .map(({ files, rules }) => ({
      files,
      rules: Object.fromEntries(
        Object.entries(rules).filter(([rule]) => ZERO_RULES.some((entry) => entry.rule === rule)),
      ),
    }))
    .filter((override) => Object.keys(override.rules).length > 0);
}

/**
 * ZERO_RULES 里挂在 oxlint **非内建** namespace 下的规则需要的 ESLint 插件包。
 * `eslint` / `typescript` / `unicorn` / `react` / `import` 是 oxlint 内建 namespace，
 * 不需要 jsPlugins；`perfectionist` 是 ESLint 插件，必须显式挂上（否则探针配置
 * 解析都不通过 —— `Plugin 'perfectionist' not found`）。
 */
const NON_NATIVE_PLUGINS = [{ prefix: "perfectionist", pkg: "eslint-plugin-perfectionist" }];

/**
 * 规则名 → 它所属的 namespace。
 *
 * eslint 核心规则在清单里写的是**裸名**（`default-case` / `no-script-url`），没有 `/`；
 * 直接 `rule.slice(0, rule.indexOf("/"))` 会在 `indexOf === -1` 时截掉最后一个字符
 * （实测：`default-case` → `default-cas`，探针配置当场 `Unknown plugin`，闸退 2）。
 *
 * @param {string} rule
 */
function namespaceOf(rule) {
  const slash = rule.indexOf("/");
  return slash === -1 ? "eslint" : rule.slice(0, slash);
}

/** `plugins:` 声明里**不需要**出现的内建族（eslint 核心规则无需声明）。 */
const NATIVE_PLUGIN_NO_DECLARATION = new Set(["eslint"]);

/**
 * oxlint `plugins:` 的声明语义是**替换**而不是追加：写了一行，缺省的
 * `unicorn` / `typescript` / `oxc` 就被这一行挤掉（实测：`plugins: ["import",
 * "react"]` 让 `unicorn(no-negated-condition)` 从 `--rules` 的 Enabled 列消失）。
 * 所以声明集合必须包含清单涉及的**全部内建族**，不能只挑「缺的」那几个 ——
 * `react` / `import` 不声明不生效（#2777 的教训，探针把它原样带进来过：
 * ISSUE #3340，4 条静默空转），`unicorn` 不带上则反被挤掉。
 *
 * 排除两族：`eslint`（核心规则不需要声明）与全部 jsPlugins 族（它们走
 * `jsPlugins:` 那一行，写进 `plugins:` 反而是 `Unknown plugin` —— plugins 数组
 * 只收内建名，实测三形态见 writeProbeConfig 注释）。
 */
function requiredNativePlugins() {
  const exclude = new Set([
    ...NATIVE_PLUGIN_NO_DECLARATION,
    ...NON_NATIVE_PLUGINS.map(({ prefix }) => prefix),
  ]);
  const out = new Set();
  for (const { rule } of ZERO_RULES) {
    const prefix = namespaceOf(rule);
    if (!exclude.has(prefix)) {
      out.add(prefix);
    }
  }
  return [...out].sort();
}

/**
 * 探针配置自检：清单里的每条规则，其 namespace 必须要么是**缺省即开**的
 * （`unicorn` / `typescript` / `oxc` / `eslint`），要么出现在生成的
 * `plugins:` / `jsPlugins:` 里。缺了 = 该规则在探针里**静默空转**（「0 命中」
 * 不是扫过的 0）—— 这闸就只剩自话自说了，退 2 停跑。
 */
/**
 * @param {{ nativePlugins: string[], jsPluginPrefixes: string[] }} input
 */
function assertEveryRuleRegistered({ nativePlugins, jsPluginPrefixes }) {
  const defaultOn = new Set(["unicorn", "typescript", "oxc", "eslint"]);
  const covered = new Set([...defaultOn, ...nativePlugins, ...jsPluginPrefixes]);
  const missing = [
    ...new Set(ZERO_RULES.map(({ rule }) => namespaceOf(rule)).filter((p) => !covered.has(p))),
  ];
  if (missing.length > 0) {
    console.error(
      `[没跑起来] ZERO_RULES 里这些 namespace 没有被探针配置注册（缺 plugins/jsPlugins 声明 ⇒ 规则静默空转）：${missing.join(", ")} —— 按 ISSUE #2777 / #3340 的口径，新增 namespace 要么进 NATIVE_PLUGINS_NEEDING_DECLARATION / NON_NATIVE_PLUGINS，要么确认它缺省即开。`,
    );
    process.exit(2);
  }
}

/**
 * 解析探针需要的 jsPlugins，返回写进配置的那几行（不需要时是空串）。
 *
 * specifier 写**绝对路径**：oxlint 按「配置文件位置」向上找 `node_modules` 来解析
 * npm 包名形态，而 pnpm 隔离布局下这些插件只存在于 `.pnpm` 子级 —— 顶层没有链接，
 * 从任何配置位置都够不到（实测包名形态恒 `Cannot find module`）。解析基准取
 * `oxlint-config-awesomeness` 的真身位置：它是这些插件的直接依赖（预设自己的
 * `jsPlugins` 也在用它们），从它所在的那层 `node_modules` resolve 恰好可达。
 * 解析不到就不写那一行 —— 让 oxlint 自己把「插件缺失」报出来（退 2 的形态），
 * 不在这里编一个静默降级。
 */
function jsPluginsLines() {
  const presetPkg = createRequire(import.meta.url).resolve(
    "oxlint-config-awesomeness/package.json",
  );
  const req = createRequire(presetPkg);
  const entries = [];
  for (const { prefix, pkg } of NON_NATIVE_PLUGINS) {
    if (!ZERO_RULES.some(({ rule }) => rule.startsWith(`${prefix}/`))) {
      continue;
    }
    const abs = req.resolve(pkg).replaceAll("\\", "/");
    entries.push(`{ name: ${JSON.stringify(prefix)}, specifier: ${JSON.stringify(abs)} }`);
  }
  if (entries.length === 0) {
    return "";
  }
  return `  jsPlugins: [${entries.join(", ")}],\n`;
}

/**
 * 探针配置每次运行现生成。落点是 `node_modules/.cache/`：gitignored、且 oxlint
 * 默认不扫 node_modules（放仓库根会被当成待扫源码）。
 *
 * ⚠️ 探针**不 extends 预设**（判据侧 `toErrorEntry()` 走的是 Node 侧对预设对象的
 * 读取，与这里无关）：extends 会把预设的整组 `jsPlugins`（`@nkzw/eslint-plugin`
 * 那一批）拖进来，而它们按**配置文件位置**解析 specifier，pnpm 隔离布局下
 * 顶层没有链接 ⇒ 从任何配置位置都够不到 ⇒ extends 挂在探针上等于让这一格
 * **永远停在「配置加载失败」（退 2）**。判据要判的是 ZERO_RULES 那 41 条
 * 有没有回潮：categories 全关 + 只抬清单内规则已经把预设的其余负载全部关掉了，
 * extends 在这里不带来任何在场诊断，只带来插件解析这个失败面 —— 等价化简掉；
 * 清单内**非内建** namespace 的插件由 `jsPluginsLines()` 按绝对路径显式挂上，
 * **需要显式声明**的内建族由 `requiredNativePlugins()` 推导进 `plugins:` ——
 * 两份名单都从 ZERO_RULES 推导，`assertEveryRuleRegistered()` 兜底：新规则族
 * 没被任何一份覆盖时探针当场退 2，不再可能静默空转（ISSUE #3340）。
 */
function writeProbeConfig() {
  const cacheDir = path.join(ROOT, "node_modules", ".cache");
  mkdirSync(cacheDir, { recursive: true });
  const configPath = path.join(cacheDir, "oxlint-zero-rules.config.mjs");
  const nativePlugins = requiredNativePlugins();
  const jsPluginPrefixes = NON_NATIVE_PLUGINS.filter(({ prefix }) =>
    ZERO_RULES.some(({ rule }) => rule.startsWith(`${prefix}/`)),
  ).map(({ prefix }) => prefix);
  assertEveryRuleRegistered({ nativePlugins, jsPluginPrefixes });
  /* `plugins:` 数组只收**内建**插件名 —— 写 jsPlugins 的名字（如 perfectionist）
   * 反而报 `Unknown plugin`（实测三形态：无 plugins 行 + jsPlugins ⇒ 工作；
   * plugins 内建 + jsPlugins ⇒ 工作；plugins 含 jsPlugins 名 ⇒ 解析失败）。
   * jsPlugins 的 name 只是命名空间前缀，走它自己那一行。 */
  const pluginsLine =
    nativePlugins.length > 0
      ? `  plugins: [${nativePlugins.map((p) => JSON.stringify(p)).join(", ")}],\n`
      : "";
  const body = `// 本文件由 scripts/gates/check-oxlint-zero-rules.mjs 每次运行现生成，勿手改。
// 不 extends 预设（jsPlugins 的 specifier 从配置位置解析，pnpm 隔离布局下够不到
// @nkzw —— 见生成方 check-oxlint-zero-rules.mjs 的 writeProbeConfig 注释）。
import { defineConfig } from "oxlint";

export default defineConfig({
${pluginsLine}${jsPluginsLines()}  categories: {
    correctness: "off",
    suspicious: "off",
    perf: "off",
    style: "off",
    restriction: "off",
    nursery: "off",
    pedantic: "off",
  },
  overrides: ${JSON.stringify(scopeOverridesForZeroRules(), null, 2)},
  rules: ${JSON.stringify(buildRulesObject(), null, 2)},
});
`;
  writeFileSync(configPath, body, "utf8");
  return configPath;
}

/**
 * `--staged` 的输入面：只取暂存区里新增 / 修改 / 重命名后的源码文件。
 *
 * 用 `git diff --cached` 而不是 `git status`：后者会把未暂存改动混进来，快检就不再
 * 对应「这次提交带进来的内容」。删除项由 `--diff-filter=ACMR` 排除；扩展名过滤见
 * `STAGED_EXTENSIONS`。读不到暂存清单时报 2，不冒充「没有可扫文件」。
 */
function stagedSourcePaths() {
  const res = runGateStep("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"], {
    cwd: ROOT,
    maxBuffer: 64 * 1024 * 1024,
    timeoutMs: 30_000,
  });
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
  if ((res.error !== undefined && res.error !== null) || res.status !== 0) {
    const reason =
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      res.error !== undefined && res.error !== null ? res.error.message : String(res.stderr);
    console.error(`[没跑起来] 读不到暂存文件清单：${reason.trim()}`);
    process.exit(2);
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  return filterStagedSourcePaths(String(res.stdout ?? ""));
}

/**
 * 暂存清单原文（`git diff --cached --name-only --diff-filter=ACMR -z` 的 stdout）
 * → 可交给 oxlint 的源码路径。
 *
 * 收成纯函数是为了可单测（#5578：暂存快检必须证明「新增文件整文件进了扫描」，
 * 而不是靠一次真实提交去验）；过滤口径只有 `STAGED_EXTENSIONS` 一份。
 *
 * @param {string} raw `-z` 分隔的清单原文
 * @returns {string[]}
 */
export function filterStagedSourcePaths(raw) {
  return raw
    .split("\0")
    .filter((file) => file !== "" && STAGED_EXTENSIONS.has(path.extname(file).toLowerCase()));
}

/**
 * 探针是否挂 `--type-aware`（ISSUE #4884）：**只有全仓档**挂。
 *
 * `--staged` 快检与全仓档此前共用同一个判断 `paths.length === 0`，而 staged 模式的
 * `paths` 恰好也是空数组 ⇒ 快检同样起一轮 TS 程序。成本由机器负载决定而非文件数：
 * 同一对暂存文件在本机实测带类型感知 >300s（撞预算退 2）、不带 15.1s。D0 是串行前置档，
 * 这一条能把整组预算吃穿，让「提交自身的形态」这一档整体没结论。
 *
 * 类型层规则的覆盖面不丢：D 组全仓档（推送那一跳的 `check:premerge`）与平台侧
 * `ci-heavy-gates.mjs`（读同一份钩子注册表）都走全仓档、都带 `--type-aware`；
 * 「重档留给平台」是本仓既有的档位口径（规范 §13.5.25）。契约自测档扫的是仓外临时
 * 夹具、无 tsconfig 可挂，且负控只选语法级规则（见文件头）。
 *
 * @param {boolean} staged
 * @param {string[]} paths
 * @returns {boolean}
 */
export function needsTypeAware(staged, paths) {
  return !staged && paths.length === 0;
}

function main() {
  const argv = process.argv.slice(2);
  const staged = argv.includes("--staged");
  const paths = argv.filter((arg) => arg !== "--staged");
  if (staged && paths.length > 0) {
    console.error("[没跑起来] --staged 与显式路径参数互斥；快检的输入面只能是本次暂存区。");
    process.exit(2);
  }
  const stagedPaths = staged ? stagedSourcePaths() : [];
  if (staged && stagedPaths.length === 0) {
    console.log("[skip] 暂存区没有源码文件，已清零 oxlint 规则集快检按输入面跳过。");
    return;
  }
  const configPath = writeProbeConfig();
  /* 直起包真身（#2572 同一条路）：`.bin/oxlint.cmd` 只有 cmd.exe 解释得动，
   * 挂 `shell: true` 去起它撞的是 Node 26 的 DEP0190（spawn-shell-scan 那条
   * 硬闸当场红 —— 这一笔修的正是它）。`resolveBinEntryByName("oxlint")` 按垫片名
   * 解析（不按依赖名：oxlint 的 bin 键与依赖名同名，这里两者恰好一致，
   * 但口径上仍按名字走，与 ci-run-tool 同一份地基）。 */
  const entry = resolveBinEntryByName("oxlint", { root: ROOT });
  if (entry === null) {
    console.error(
      "[没跑起来] 解析不到 oxlint 的包真身入口 —— 要么没装（先 `pnpm install`），要么 pnpm 换了垫片写法。自查：`node scripts/lib/package-bin-entry.mjs --by-name oxlint`",
    );
    process.exit(2);
  }
  const args = ["--config", configPath, "--format", "json"];
  if (needsTypeAware(staged, paths)) {
    args.push("--type-aware");
  }
  args.push(...(staged ? stagedPaths : paths));
  /* 预算 300s（ISSUE #4601）：全仓 type-aware 探针挂死（杀软锁文件等）不再无限
   * 卡住提交；超时走下方「没跑起来」出口落 2，不冒充判据红。 */
  const res = runGateStep(process.execPath, [entry, ...args], {
    cwd: ROOT,
    maxBuffer: 64 * 1024 * 1024,
    timeoutMs: 300_000,
  });
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
  if (res.error !== undefined && res.error !== null) {
    console.error(
      `[没跑起来] oxlint 进程没起来${res.timedOut ? "（墙钟预算处被砍）" : ""}：${res.error.message}`,
    );
    process.exit(2);
  }
  // oxlint 有诊断时退 1，所以 status 不是判决面；判决面只有 stdout 是不是 JSON。
  let report;
  try {
    report = JSON.parse(String(res.stdout));
  } catch {
    console.error("[没跑起来] oxlint 输出不是 JSON（配置加载失败一类）。stderr 头部：");
    console.error(String(res.stderr).slice(0, 2000));
    process.exit(2);
  }
  const files = typeof report.number_of_files === "number" ? report.number_of_files : 0;
  /* 输入面对账（#5578）：`number_of_files` 是**真正扫到**的份数。输入面点名了 N 份
   * 而它只扫了 M < N 份 ⇒ 有路径没进扫描（忽略规则 / 扩展名 / 配置拒绝），此时
   * 「0 命中」是「没扫到」的 0 —— 按「没跑起来」退 2，不许冒充绿。 */
  const requestedFiles = staged ? stagedPaths.length : paths.length;
  if (requestedFiles > 0 && files < requestedFiles) {
    console.error(
      `[没跑起来] oxlint 只扫了 ${files} 份文件，而输入面有 ${requestedFiles} 份 —— ` +
        "有路径没有被真正扫描（忽略规则 / 扩展名 / 配置），「0 命中」不成立。",
    );
    process.exit(2);
  }
  if (!staged && paths.length === 0 && files === 0) {
    console.error("[没跑起来] 全仓档扫到 0 份文件 —— 「一条都没判」不许读成「0 命中」。");
    process.exit(2);
  }
  const codes = new Set(ZERO_RULES.map(({ rule }) => diagnosticCode(rule)));
  const diagnostics = Array.isArray(report.diagnostics) ? report.diagnostics : [];
  const hits = diagnostics.filter(
    (/** @type {{ code?: unknown }} */ d) => typeof d.code === "string" && codes.has(d.code),
  );
  if (hits.length > 0) {
    console.error(
      `已清零 oxlint 规则集回潮：${hits.length} 处命中（清单 ${ZERO_RULES.length} 条，溯源见 scripts/gates/check-oxlint-zero-rules.mjs 的 ZERO_RULES）：`,
    );
    for (const d of hits) {
      const span = Array.isArray(d.labels) && d.labels.length > 0 ? d.labels[0].span : undefined;
      const where =
        span === undefined ? String(d.filename) : `${d.filename}:${span.line}:${span.column}`;
      console.error(`  ${where}  ${String(d.code)}  ${String(d.message).split("\n")[0]}`);
    }
    console.error(
      "修法：按该规则清零批的既有形态改写（读数与形态见对应 changelog 碎片），不是抬基线、不是加禁用。",
    );
    process.exit(1);
  }
  console.log(
    `[ok] 已清零 oxlint 规则集 ${ZERO_RULES.length} 条${staged ? "暂存面" : "全仓"} 0 命中（扫描 ${files} 份文件）。`,
  );
}

/* 被测试 import 时只取纯函数，不能在这里把整条探针跑起来（同 ci-heavy-gates.mjs 的口径）。 */
// oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  main();
}

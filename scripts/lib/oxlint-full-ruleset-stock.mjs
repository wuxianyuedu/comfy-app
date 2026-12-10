/**
 * 「全规则档」有存量的 35 条规则（ISSUE #6455）：规则本体 + 逐文件挂账，**唯一出处**。
 *
 * ## 为什么是「开规则 + 按文件挂账」
 *
 * 这 35 条是 `oxlint-config-awesomeness` 里本仓挂得上、判决面此前没开的规则；一次全开会让
 * 判决口从 0 诊断变成 9014 诊断（2026-12-10 根目录 `--type-aware` 探针），`pnpm lint` 当场红。
 * 所以走 T1 语义规则批（#3167）那套：**规则本体开在 `rules:`**（新代码必须遵守），
 * **存量在 `overrides[]` 里按逐字文件路径挂账**（每条规则一份名单，见 `./oxlint-full-ruleset-stock/`）。
 * 名单是逐字路径而不是 glob —— 新增文件**不自动继承**豁免，这一条是整套机制的重点。
 *
 * ## 值照抄预设
 *
 * 规则值与选项逐字来自预设（含 `typescript/no-unnecessary-condition` 的
 * `allowConstantLoopConditions`、`max-lines` 的 400 行、`react/function-component-definition`
 * 的 `arrow-function` 等），只把 severity 抬到 error —— 与 `scripts/gates/check-oxlint-zero-rules.mjs`
 * 对「预设已有条目」的抬档口径一致。改预设版本时要回来对一遍，别只改代码。
 * eslint 核心规则在 oxlint 里的键是**裸名**（`no-console` 而不是 `eslint/no-console`）：写错前缀
 * 不会报错，只会静默不判 —— 所以下面的键一律按判决配置的拼法写。
 *
 * ## 清账怎么记
 *
 * 每条规则一份名单（超过 380 行按份切，只为守住 `max-lines` 400 行），内容是
 * `{ 相对路径: 该文件存量处数 }`：清一份就删一行，那份文件的规则随之回到判决面；
 * 整条规则清完就删掉它的模块与下面 `fullRulesetStock` 里的那一行。读数、批次切法与逐条出处见
 * `docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.5。
 *
 * §18.4 三选一：本模块是第三类（纯数据、零 Node 内建 import、零依赖），由 `.mjs` 配置在构建期
 * 静态 import，不带 `server-only`。
 */
/**
 * 「全规则档」有存量的 35 条规则（ISSUE #6455）：规则本体 + 逐文件挂账，**唯一出处**。
 *
 * ## 为什么是「开规则 + 按文件挂账」
 *
 * 这 35 条是 `oxlint-config-awesomeness` 里本仓挂得上、判决面此前没开的规则；一次全开会让
 * 判决口从 0 诊断变成 9014 诊断（2026-12-10 根目录 `--type-aware` 探针），`pnpm lint` 当场红。
 * 所以走 T1 语义规则批（#3167）那套：**规则本体开在 `rules:`**（新代码必须遵守），
 * **存量在 `overrides[]` 里按逐字文件路径挂账**（每条规则一份名单，见 `./oxlint-full-ruleset-stock/`）。
 * 名单是逐字路径而不是 glob —— 新增文件**不自动继承**豁免，这一条是整套机制的重点。
 *
 * ## 值照抄预设
 *
 * 规则值与选项逐字来自预设（含 `typescript/no-unnecessary-condition` 的
 * `allowConstantLoopConditions`、`max-lines` 的 400 行、`react/function-component-definition`
 * 的 `arrow-function` 等），只把 severity 抬到 error —— 与 `scripts/gates/check-oxlint-zero-rules.mjs`
 * 对「预设已有条目」的抬档口径一致。改预设版本时要回来对一遍，别只改代码。
 * eslint 核心规则在 oxlint 里的键是**裸名**（`no-console` 而不是 `eslint/no-console`）：写错前缀
 * 不会报错，只会静默不判 —— 所以下面的键一律按判决配置的拼法写。
 *
 * ## 清账怎么记
 *
 * 每条规则一份名单（超过 380 行按份切，只为守住 `max-lines` 400 行），内容是
 * `{ 相对路径: 该文件存量处数 }`：清一份就删一行，那份文件的规则随之回到判决面；
 * 整条规则清完就删掉它的模块与下面 `fullRulesetStock` 里的那一行。读数、批次切法与逐条出处见
 * `docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.5。
 *
 * §18.4 三选一：本模块是第三类（纯数据、零 Node 内建 import、零依赖），由 `.mjs` 配置在构建期
 * 静态 import，不带 `server-only`。
 */
import { stock as noNonNullAssertion } from "./oxlint-full-ruleset-stock/no-non-null-assertion.mjs";
import { stock as noUnnecessaryConditionP1 } from "./oxlint-full-ruleset-stock/no-unnecessary-condition-p1.mjs";
import { stock as noUnnecessaryConditionP2 } from "./oxlint-full-ruleset-stock/no-unnecessary-condition-p2.mjs";
import { stock as noConsole } from "./oxlint-full-ruleset-stock/no-console.mjs";
import { stock as functionComponentDefinitionP1 } from "./oxlint-full-ruleset-stock/function-component-definition-p1.mjs";
import { stock as functionComponentDefinitionP2 } from "./oxlint-full-ruleset-stock/function-component-definition-p2.mjs";
import { stock as filenameCaseP1 } from "./oxlint-full-ruleset-stock/filename-case-p1.mjs";
import { stock as filenameCaseP2 } from "./oxlint-full-ruleset-stock/filename-case-p2.mjs";
import { stock as arrayType } from "./oxlint-full-ruleset-stock/array-type.mjs";
import { stock as curly } from "./oxlint-full-ruleset-stock/curly.mjs";
import { stock as maxNestedCallbacks } from "./oxlint-full-ruleset-stock/max-nested-callbacks.mjs";
import { stock as noVarRequires } from "./oxlint-full-ruleset-stock/no-var-requires.mjs";
import { stock as maxLines } from "./oxlint-full-ruleset-stock/max-lines.mjs";
import { stock as noShadow } from "./oxlint-full-ruleset-stock/no-shadow.mjs";
import { stock as noUnderscoreDangle } from "./oxlint-full-ruleset-stock/no-underscore-dangle.mjs";
import { stock as maxDepth } from "./oxlint-full-ruleset-stock/max-depth.mjs";
import { stock as promiseFunctionAsync } from "./oxlint-full-ruleset-stock/promise-function-async.mjs";
import { stock as noDynamicDelete } from "./oxlint-full-ruleset-stock/no-dynamic-delete.mjs";
import { stock as useUnknownInCatchCallbackVariable } from "./oxlint-full-ruleset-stock/use-unknown-in-catch-callback-variable.mjs";
import { stock as noProcessExit } from "./oxlint-full-ruleset-stock/no-process-exit.mjs";
import { stock as ruleSuppression } from "./oxlint-full-ruleset-stock/rule-suppression.mjs";
import { stock as buttonHasType } from "./oxlint-full-ruleset-stock/button-has-type.mjs";
import { stock as noParamReassign } from "./oxlint-full-ruleset-stock/no-param-reassign.mjs";
import { stock as noScriptUrl } from "./oxlint-full-ruleset-stock/no-script-url.mjs";
import { stock as globals } from "./oxlint-full-ruleset-stock/globals.mjs";
import { stock as immutability } from "./oxlint-full-ruleset-stock/immutability.mjs";
import { stock as noCycle } from "./oxlint-full-ruleset-stock/no-cycle.mjs";
import { stock as defaultCase } from "./oxlint-full-ruleset-stock/default-case.mjs";
import { stock as maxClassesPerFile } from "./oxlint-full-ruleset-stock/max-classes-per-file.mjs";
import { stock as noAlert } from "./oxlint-full-ruleset-stock/no-alert.mjs";
import { stock as noEval } from "./oxlint-full-ruleset-stock/no-eval.mjs";
import { stock as noInvalidVoidType } from "./oxlint-full-ruleset-stock/no-invalid-void-type.mjs";
import { stock as noDocumentCookie } from "./oxlint-full-ruleset-stock/no-document-cookie.mjs";
import { stock as noDanger } from "./oxlint-full-ruleset-stock/no-danger.mjs";
import { stock as purity } from "./oxlint-full-ruleset-stock/purity.mjs";
import { stock as importExport } from "./oxlint-full-ruleset-stock/export.mjs";
import { stock as noCloneElement } from "./oxlint-full-ruleset-stock/no-clone-element.mjs";
import { stock as noImplicitCoercion } from "./oxlint-full-ruleset-stock/no-implicit-coercion.mjs";

/**
 * 35 条规则本体（判决面 `rules:`）：值照抄预设、severity 一律 error。
 *
 * 类型钉成 oxlint 自己的 `DummyRuleMap`：不注解的话对象字面量会被 widen 成 `string`，
 * 在 `oxlint.parity.config.mjs` 的 `rules:` 处报 TS2322（脚本档 tsc 棘轮零容忍新增）。
 *
 * @type {import("oxlint").DummyRuleMap}
 */
export const fullRulesetStockRules = {
  "typescript/no-non-null-assertion": "error",
  "typescript/no-unnecessary-condition": [
    "error",
    { allowConstantLoopConditions: "only-allowed-literals" },
  ],
  "no-console": "error",
  "react/function-component-definition": [
    "error",
    { namedComponents: "arrow-function", unnamedComponents: "arrow-function" },
  ],
  "unicorn/filename-case": [
    "error",
    /* 预设的默认值就是这两条：`ignore` 压住 `[id]` / `_x` 这类文件名。原值里的 `\[.*\]`
     * 是正则源码，用 String.raw 免得再逃一层（`unicorn/prefer-string-raw` 也要求这么写）。 */
    { case: "kebabCase", ignore: [String.raw`\[.*\]`, "^_.*"] },
  ],
  "typescript/array-type": ["error", { default: "generic" }],
  curly: "error",
  "max-nested-callbacks": ["error", { max: 3 }],
  "typescript/no-var-requires": "error",
  "max-lines": ["error", { max: 400, skipBlankLines: true, skipComments: true }],
  "no-shadow": "error",
  "no-underscore-dangle": ["error", { allow: ["_all", "_avg", "_count", "_max", "_min", "_sum"] }],
  "max-depth": ["error", { max: 4 }],
  "typescript/promise-function-async": ["error", { checkArrowFunctions: false }],
  "typescript/no-dynamic-delete": "error",
  "typescript/use-unknown-in-catch-callback-variable": "error",
  "unicorn/no-process-exit": "error",
  "react/rule-suppression": "error",
  "react/button-has-type": "error",
  "no-param-reassign": "error",
  "no-script-url": "error",
  "react/globals": "error",
  "react/immutability": "error",
  "import/no-cycle": "error",
  "default-case": "error",
  "max-classes-per-file": ["error", { max: 1 }],
  "no-alert": "error",
  "no-eval": "error",
  "typescript/no-invalid-void-type": "error",
  "unicorn/no-document-cookie": "error",
  "react/no-danger": "error",
  "react/purity": "error",
  "import/export": "error",
  "react/no-clone-element": "error",
  "no-implicit-coercion": ["error", { allow: ["!!"] }],
};

/**
 * 把同一条规则按份切开的名单合回一份（键不重叠：切法是按路径排序后顺序切片）。
 *
 * @param {Record<string, number>[]} parts
 */
function mergeStock(parts) {
  /** @type {Record<string, number>} */
  const merged = {};
  for (const part of parts) {
    Object.assign(merged, part);
  }
  return merged;
}

/**
 * 逐文件挂账名单（规则 → `{ 路径: 处数 }`）。挂账块只从这份清单派生，不在配置里抄第二份。
 *
 * @type {{ rule: string, files: Record<string, number> }[]}
 */
export const fullRulesetStock = [
  { rule: "typescript/no-non-null-assertion", files: noNonNullAssertion },
  {
    rule: "typescript/no-unnecessary-condition",
    files: mergeStock([noUnnecessaryConditionP1, noUnnecessaryConditionP2]),
  },
  { rule: "no-console", files: noConsole },
  {
    rule: "react/function-component-definition",
    files: mergeStock([functionComponentDefinitionP1, functionComponentDefinitionP2]),
  },
  { rule: "unicorn/filename-case", files: mergeStock([filenameCaseP1, filenameCaseP2]) },
  { rule: "typescript/array-type", files: arrayType },
  { rule: "curly", files: curly },
  { rule: "max-nested-callbacks", files: maxNestedCallbacks },
  { rule: "typescript/no-var-requires", files: noVarRequires },
  { rule: "max-lines", files: maxLines },
  { rule: "no-shadow", files: noShadow },
  { rule: "no-underscore-dangle", files: noUnderscoreDangle },
  { rule: "max-depth", files: maxDepth },
  { rule: "typescript/promise-function-async", files: promiseFunctionAsync },
  { rule: "typescript/no-dynamic-delete", files: noDynamicDelete },
  {
    rule: "typescript/use-unknown-in-catch-callback-variable",
    files: useUnknownInCatchCallbackVariable,
  },
  { rule: "unicorn/no-process-exit", files: noProcessExit },
  { rule: "react/rule-suppression", files: ruleSuppression },
  { rule: "react/button-has-type", files: buttonHasType },
  { rule: "no-param-reassign", files: noParamReassign },
  { rule: "no-script-url", files: noScriptUrl },
  { rule: "react/globals", files: globals },
  { rule: "react/immutability", files: immutability },
  { rule: "import/no-cycle", files: noCycle },
  { rule: "default-case", files: defaultCase },
  { rule: "max-classes-per-file", files: maxClassesPerFile },
  { rule: "no-alert", files: noAlert },
  { rule: "no-eval", files: noEval },
  { rule: "typescript/no-invalid-void-type", files: noInvalidVoidType },
  { rule: "unicorn/no-document-cookie", files: noDocumentCookie },
  { rule: "react/no-danger", files: noDanger },
  { rule: "react/purity", files: purity },
  { rule: "import/export", files: importExport },
  { rule: "react/no-clone-element", files: noCloneElement },
  { rule: "no-implicit-coercion", files: noImplicitCoercion },
];

/**
 * 挂账名单里的逐字路径 → oxlint `overrides[].files` 的 glob 模式。
 *
 * 名单是逐字路径，但 glob 里 `[` / `]` 是字符类语法：`src/app/api/generated/[...path]/route.ts`
 * 原样写进去会被读成「一个字符 ∈ {.,p,a,t,h}」，那份文件就从挂账块里漏出去（实测：文件照样报
 * `typescript/no-unnecessary-condition`，挂账形同虚设）。globset 的写法是把字面量塞回字符类：
 * `[` → `[[]`、`]` → `[]]`。其余字符（`(main)` 的圆括号等）在 globset 里就是字面量，
 * 不转义 —— 多转一处只会让模式匹配不到自己。
 *
 * @param {string} literalPath
 */
function toGlobPattern(literalPath) {
  let pattern = "";
  for (const char of literalPath) {
    pattern += char === "[" ? "[[]" : char === "]" ? "[]]" : char;
  }
  return pattern;
}

/**
 * 判决面 `overrides[]` 的挂账块：每条规则一档，`files` 取名单的键（逐字路径转 glob 模式），
 * 规则置 `off`。只在名单里那几份文件上关掉，新增文件不继承。
 *
 * @type {{ files: string[], rules: Record<string, "off"> }[]}
 */
export const fullRulesetStockOverrides = fullRulesetStock.map(({ rule, files }) => ({
  files: Object.keys(files).map(toGlobPattern),
  rules: { [rule]: "off" },
}));

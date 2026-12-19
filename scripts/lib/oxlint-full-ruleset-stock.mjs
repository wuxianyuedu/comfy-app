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
 * ## 当前进度（2026-12-11）
 *
 * 规则表始终是 35 条（清了也不关，继续判新代码）；**挂账名单比它少**，少掉的就是已清完的。
 * A 批第一块清了 7 条（纯语法，48 处）：`no-implicit-coercion` / `import/export` /
 * `default-case` / `react/button-has-type` / `no-script-url` /
 * `typescript/no-invalid-void-type` / `unicorn/no-document-cookie`。
 * 第二块又清 5 条（行为面，36 处）：`no-param-reassign`（18，真改写）/
 * `react/no-danger`（3，收成 `ui/trusted-html` 的单一注入点）/
 * `no-eval`（4，收成 `tests/helpers/page-script.ts` 的一处台账禁用）/
 * `react/no-clone-element`（2）、`react/globals`（9）（两族是 API / 测试探针形态，
 * 逐行台账禁用并写理由）。
 * 第三块清 `max-classes-per-file` 的 4/6 份（余 2 份仓储，另单处理），第四块清
 * `react/purity`（3）与 `react/immutability`（9）：都是 React Compiler 语义，靠
 * 「渲染期只读、提交后再写」与「ref 的写入口只留给持有者」两招，**没有**台账禁用。
 * 余 21 条。清完的都同批进了
 * `scripts/gates/check-oxlint-zero-rules.mjs` 的 ZERO_RULES：回潮在那里当场红。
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
     * 是正则源码，用 String.raw 免得再逃一层（`unicorn/prefer-string-raw` 也要求这么写）。
     * 追加 `^[A-Z].*\.tsx$`：R1 已强制 src 下 `.tsx` 组件文件 PascalCase（ui/ 除外反向），
     * 与 kebab-case 互斥；组件文件名判据归 R1，本规则继续管 .ts 等其余文件。 */
    {
      case: "kebabCase",
      ignore: [String.raw`\[.*\]`, "^_.*", String.raw`^[A-Z].*\.tsx$`],
    },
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
 * 逐文件挂账名单（规则 → `{ 路径: 处数 }`）。挂账块只从这份清单派生，不在配置里抄第二份。
 *
 * @type {{ rule: string, files: Record<string, number> }[]}
 */
export const fullRulesetStock = [];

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
export function toGlobPattern(literalPath) {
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

/**
 * 规则的文件类例外（唯一出处）：按文件类说明规则在语义上不适用。
 *
 * 与上面的逐文件挂账不是一回事：挂账是存量豁免、清一份删一行；这里是
 * 规则适用范围 —— 同一类新文件继续适用。模式统一以目录通配前缀开头，配置被
 * 放到 `node_modules/.cache/` 等非仓库根位置时也能匹配到仓库内路径。
 *
 * @type {{ rule: string, files: string[], reason: string }[]}
 */
export const fullRulesetScopeExclusions = [
  {
    rule: "typescript/no-non-null-assertion",
    files: ["**/tests/**", "**/e2e/**", "**/*.test.*", "**/*.spec.*", "**/__tests__/**"],
    reason:
      "测试夹具里查得元素后带 ! 访问是常见写法；生产代码的非空断言由 check-non-null-assertions 硬闸守，该闸本就豁免测试文件。",
  },
  {
    rule: "max-nested-callbacks",
    files: ["**/tests/**", "**/e2e/**", "**/*.test.*", "**/*.spec.*", "**/__tests__/**"],
    reason: "测试的 describe / it / act 天然多层回调，属用例组织方式而非生产函数复杂度信号。",
  },
  {
    rule: "typescript/no-var-requires",
    files: ["**/*.cjs"],
    reason: "CommonJS 脚本只能用 require，规则判的是 ESM 侧把模块加载写成 require 的形态。",
  },
  {
    rule: "no-console",
    files: [
      "**/scripts/**",
      "**/tools/**",
      "**/e2e/**",
      "**/tests/**",
      "**/*.test.*",
      "**/*.spec.*",
      "**/__tests__/**",
    ],
    reason:
      "命令行脚本与工具的 stdout 就是输出界面，测试需要替换 / 断言 console；客户端与启动期的日志口径由项目日志契约另管。",
  },
  {
    rule: "max-lines",
    files: ["**/tests/**", "**/e2e/**", "**/*.test.*", "**/*.spec.*", "**/__tests__/**"],
    reason:
      "测试套件按用例聚合在单文件是常见组织方式；生产文件的超限存量已逐文件写明行内禁用，新文件仍受 400 行约束。",
  },
];

/**
 * 判决面 `overrides[]` 的文件类例外块（由上面逐条派生，不抄第二份）。
 *
 * @type {{ files: string[], rules: Record<string, "off"> }[]}
 */
export const fullRulesetScopeOverrides = fullRulesetScopeExclusions.map(({ rule, files }) => ({
  files,
  rules: { [rule]: "off" },
}));

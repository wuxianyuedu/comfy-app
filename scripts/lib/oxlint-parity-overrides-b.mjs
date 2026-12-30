import { storeSelectorEntries } from "./store-selector-hooks.mjs";
import { parityTsRulesA } from "./oxlint-parity-ts-rules-a.mjs";
import { parityTsRulesB } from "./oxlint-parity-ts-rules-b.mjs";
import { fullRulesetOverrides } from "./oxlint-full-ruleset-batch.mjs";
import {
  fullRulesetScopeOverrides,
  fullRulesetStockOverrides,
} from "./oxlint-full-ruleset-stock.mjs";

/** @type {import("oxlint").OxlintOverride[]} */
export const parityOverridesB = [
  {
    files: [
      "src/**/*.{ts,tsx,mts,cts}",
      "tests/**/*.{ts,tsx,mts,cts}",
      "scripts/**/*.{ts,tsx,mts,cts}",
      "e2e/**/*.{ts,tsx,mts,cts}",
      "tools/**/*.{ts,tsx,mts,cts}",
      ".storybook/**/*.{ts,tsx,mts,cts}",
      "*.config.{ts,tsx,mts,cts}",
    ],
    /* `@next/next/no-location-assign-relative-destination` 靠 `sourceCode.scopeManager`
     * 的全局作用域判 `location` 是不是全局引用；不声明这些全局名，规则会**永远不报**
     * （`isGlobalReference` 直接落空）。只落在 TS 档：`.cjs` 门禁脚本里有自造的
     * `window` / `self` 变量，声明成全局会让 `no-redeclare` 误报一片。 */
    globals: {
      document: "readonly",
      globalThis: "readonly",
      location: "readonly",
      self: "readonly",
      window: "readonly",
    },
    rules: { ...parityTsRulesA, ...parityTsRulesB },
  },
  {
    /* 重复属性判定与测试夹具隔离：原 `check-ts-duplicate-keys.cjs` 默认不扫测试文件
     * （重复键常是有意夹具）；生产源码由 `no-dupe-keys` 判，测试面保持豁免。 */
    files: ["**/tests/**", "**/e2e/**", "**/*.test.*", "**/*.spec.*", "**/__tests__/**"],
    rules: { "no-dupe-keys": "off" },
  },
  {
    files: ["src/server/api/routers/**/*.ts"],
    excludeFiles: ["src/server/api/routers/**/*.test.ts"],
    rules: {
      "eslint-js/no-restricted-syntax": [
        "error",
        ...storeSelectorEntries,
        {
          selector: 'ThrowStatement > NewExpression[callee.name!="TRPCError"]',
          message:
            "router 里请抛 new TRPCError({ code, message })：裸 Error 会被 tRPC 归成 INTERNAL_SERVER_ERROR，客户端就分不出「不存在 / 越权 / 重名」（规范 §11.2.1 第七条、台账 E8）。",
        },
      ],
    },
  },
  {
    /* UI/features 不得直连 Drizzle orm（相关记录：从 eslint 的 `no-restricted-imports`
     * 迁来）。`boundaries/dependencies` 在 pnpm 下 `module.source` 为 null 时会落空，
     * 这一档是 scoped 兜底；文案与 eslint 侧逐字一致（对拍见
     * `tests/oxlint-policy-rules.test.ts`）。 */
    files: ["src/components/**", "src/features/**"],
    rules: {
      "eslint-js/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["drizzle-orm", "drizzle-orm/*"],
              message: "UI/features 不得直接依赖 Drizzle orm,请经 src/lib/core 仓储访问数据。",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["tests/helpers/**/*.{ts,tsx}"],
    rules: { "react/rules-of-hooks": "off" },
  },
  /* 实现差异（oxlint 判、eslint 不判；逐条复核后确认是 oxlint 侧误报）——
   * 观察期在闸里按文件关掉，记录进 log/tools/eslint-oxlint-parity.md。 */
  {
    // 条件对象展开 / TypedArray→Array 转换：都不是「多余的展开」。
    files: [
      "e2e/support/preflight-browser.mjs",
      "e2e/critical-flows.spec.ts",
      "src/server/api/routers/run.ts",
    ],
    rules: { "unicorn/no-useless-spread": "off" },
  },
  {
    // cursor = end + close.length 是 for-update 的下一次 indexOf 入参，oxlint 未沿循环回路追踪。
    files: ["scripts/ui-primitives/ui-primitives-rules-p67-p86.cjs"],
    rules: { "no-useless-assignment": "off" },
  },
  {
    // (row?.x as T).y 是测试夹具里「先断言形状再取字段」的既有形态：eslint 对 TS as
    // 断言后的可选链不报，oxlint 报了。属实现差异，不是新生缺陷。
    files: [
      "src/server/api/routers/run.test.ts",
      "src/server/api/routers/generate.test.ts",
      "src/lib/production/review-types.test.ts",
    ],
    rules: { "no-unsafe-optional-chaining": "off" },
  },
  {
    files: [
      "scripts/gates/check-docs-api.cjs",
      "scripts/gates/check-theme-colors.cjs",
      "scripts/ci/ci-build-readout.mjs",
      "scripts/ci/ci-toolchain-pnpm.mjs",
      "scripts/gates/file-structure-rules.cjs",
      "src/lib/llm/video-task-util.test.ts",
      "src/lib/llm/video-task-util.ts",
      "src/lib/log/log-ansi.ts",
      "src/lib/media/materials.ts",
      "src/lib/process/executable-resolve.ts",
      "tests/ci-log.test.ts",
    ],
    rules: { "no-control-regex": "off" },
  },
  /* 「全规则档」两批（相关记录）：文件面与规则清单都在
   * `scripts/lib/oxlint-full-ruleset-batch.mjs` 的 `fullRulesetOverrides` —— 为什么
   * 两批的文件面不同、成本读数多少，也在那里的注释里；本处只引用，不抄第二份。 */
  ...fullRulesetOverrides,
  /* 「全规则档」有存量的 35 条（相关记录）的挂账块：每条规则一档，`files` 是逐字路径
   * （不是 glob，新增文件不继承），规则置 off。名单与逐份处数同出
   * `scripts/lib/oxlint-full-ruleset-stock.mjs`。 */
  ...fullRulesetStockOverrides,
  /* 规则的文件类例外（测试 / CommonJS / CLI 脚本）：名单与理由同出 oxlint-full-ruleset-stock.mjs。 */
  ...fullRulesetScopeOverrides,
];

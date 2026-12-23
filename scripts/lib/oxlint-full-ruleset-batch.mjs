/**
 * ── oxlint「全规则档」免费档批（唯一出处，ISSUE #6444）────────────────────
 *
 * 从 `oxlint.parity.config.mjs` 抽出来：那份配置已顶到基础设施层 900 行硬闸
 * （§12.6 R5 / §12.13），而「全规则档」这一批本身就是**纯数据 + 一段读数**，
 * 与配置的机制部分（三档 files 划分、策略守卫、存量挂账）互不相干 —— 拆法按职责，
 * 跟 `scripts/lib/store-selector-hooks.mjs`（#6415）同一条出口。
 *
 * ## 这批是什么
 *
 * 预设 `oxlint-config-awesomeness` 里「开着 + 本仓挂得上该插件 + 判决面此前没开」的
 * 规则共 **45 条**。其中下面这 **10 条全仓 0 命中**，抬成判决项的成本是 0；收益是
 * 这些形态的漂移从下一笔提交起就被拦。判据不是探针自报，是**判决口本身**：
 * 抬上去之后 `pnpm lint`（全仓 `--type-aware`）exit 0（2026-12-10 实测，50s）。
 *
 * 另外 35 条**有存量**（合计 9014 处 / 2042 份：`typescript/no-non-null-assertion` 1721、
 * `typescript/no-unnecessary-condition` 1509、`no-console` 1178、
 * `react/function-component-definition` 1097、`unicorn/filename-case` 682 …）已随 ISSUE #6455 一并
 * 抬成判决项，存量按逐字路径挂账在 `./oxlint-full-ruleset-stock.mjs`（清账分批见
 * `docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.5）—— 本模块只管那 10 条 0 命中的。
 *
 * ## 插件面（同一单的第二批，2026-12-10 重算）
 *
 * 旧读数把「未安装插件的规则」记成 466 条 —— 那个数**混了两件事**：一是真的没装
 * （引用即 `Plugin '…' not found`，见 #3488），二是装了但判决面没注册。按命名空间逐条
 * 重算，预设 4.7.1 全量 701 条里属外部 jsPlugin 的共 **460 条**：
 *
 * | 类 | 条数 | 处置 |
 * | --- | --- | --- |
 * | `react-doctor/*`（`oxlint-plugin-react-doctor` 0.9.23） | 432 | 本批新装依赖，见下 |
 * | `anti-slop/*`（**预设随包自带**） | 17 | 16 条全有存量（5192 处），0 条可开 |
 * | `perfectionist/*` | 6 | 不装；其中 3 条已由 `check-oxlint-zero-rules.mjs` 的 ZERO_RULES 守 |
 * | `awesomeness/*`（随包自带） | 2 | `no-novel-comments` 早就由评估尺按目录登记例外（#2924），`require-disable-reason` 59 处 |
 * | `@nkzw/*` / `no-only-tests/*` | 1 + 1 | 不装：分别为 1 条规则，后者与已开的 `vitest/no-focused-tests` 重复 |
 * | `unused-imports/*` | 1 | 本仓已装且判决面已开（#3440） |
 *
 * `react-doctor` 那 432 条里有 374 条全仓 0 命中、另有 1 条只在 `src/**` 之外命中
 * （判决面只判 `src/**`，所以对它是 0 命中）⇒ 共 **375 条**抬成判决项（下面
 * `reactDoctorFreeTier`）；
 * 56 条有存量（525 处 / 294 份，逐条见台账「四之二」）；余 2 条预设自己写 `off`
 * （`no-impure-call-at-module-scope` / `async-await-in-loop`），照预设不开。
 *
 * 为什么值得装这个依赖：本仓就是它会判的那套栈 —— react 19（`^19.3.1`）、
 * @tanstack/react-query v5（`^5.104.5`）、zustand v5（`^5.0.16`）、zod v4（`^4.6.7`）、
 * Next 16。零命中名单里 `query/*` 9 条、`zustand/*` 4 条、`zod/*` 2 条、`nextjs/*` 18 条
 * 全是这套栈的真判据；`rn/*`、`ink/*`、`tanstack-start/*` 这几族在本仓是 no-op（不影响判定）。
 *
 * ## 三处刻意的写法
 *
 * · **值照抄预设**（含选项）—— 免费档那批只把 severity 抬到 error（与
 *   `scripts/gates/check-oxlint-zero-rules.mjs` 对「预设已有条目」的抬档口径一致）；
 *   `reactDoctorFreeTier` 连 severity 都照抄（`error` / `warn` 各按预设），因为
 *   `pnpm lint` 带 `--deny-warnings`，两档在判决口上是同一件事，照抄反而让「预设说的
 *   是 error 还是 warn」这条信息留在配置里可读；
 * · `no-void` 带 `{ allowAsStatement: true }`：语句位的 `void foo();` 本来就合法
 *   （T1 #2776 的清零口径），照抄预设也就照抄了这条选项；
 * · 预设写 `off` 的两条（`react-doctor/no-impure-call-at-module-scope`、
 *   `react-doctor/async-await-in-loop`）**不抄进来** —— 照预设口径不开。
 *
 * §18.4 三选一：本模块是第三类（纯数据、零 Node 内建 import、零依赖），
 * 由 `.mjs` 配置在构建期静态 import，不带 `server-only`。
 */
import { reactDoctorLedgerBody } from "./oxlint-react-doctor-ledger.mjs";

/**
 * 「全规则档」里今天 0 命中的那 10 条（ISSUE #6444）。
 *
 * 类型直接钉成 oxlint 自己的 `DummyRuleMap`：不注解的话对象字面量会被 widen 成 `string`，
 * 在 `oxlint.parity.config.mjs` 的 `rules:` 处报 TS2322（脚本档 tsc 棘轮零容忍新增）。
 *
 * @type {import("oxlint").DummyRuleMap}
 */
export const fullRulesetFreeTier = {
  /* eslint 核心（6 条） */
  eqeqeq: "error",
  "no-throw-literal": "error",
  /* 语句位的 `void foo();` 本来就合法（T1 #2776 的清零口径） */
  "no-void": ["error", { allowAsStatement: true }],
  "prefer-promise-reject-errors": "error",
  "prefer-template": "error",
  "unicode-bom": "error",
  /* typescript（2 条） */
  "typescript/consistent-type-definitions": ["error", "type"],
  "typescript/no-import-type-side-effects": "error",
  /* unicorn（2 条） */
  "unicorn/prefer-node-protocol": "error",
  "unicorn/prefer-number-properties": "error",
};

/**
 * react-doctor 里在判决面（`src/**`）上 0 命中的 375 条（ISSUE #6444 的插件面批次）。
 *
 * 口径与取舍见本文件「插件面」一节；读数出处 = 2026-12-10 根级探针（只开这一族，
 * 扫 `src tests scripts e2e tools .storybook` + 根级 `*.config.*` 的同一张文件面）。
 * **有存量的 55 条不在这里**：本体与逐字路径挂账同住 `scripts/lib/oxlint-react-doctor-ledger.mjs`
 * 的 `reactDoctorLedgerBody`（本体补开；新增文件不继承豁免，清一份删一行）。
 *
 * 375 而不是 374 的那一条是 `no-async-event-handler-without-reentry-guard`：全仓只 1 处
 * 命中、落在 `src/**` 之外，而本批只判 `src/**` ⇒ 对判决面就是 0 命中。
 *
 * 这份清单是 `oxlint-plugin-react-doctor@0.9.23` + 预设 4.7.1 的**快照**：升这两个包时
 * 重跑探针、把新增的零命中规则手动补进来 —— 升级不会让判决面悄悄变宽，这是刻意的。
 *
 * @type {import("oxlint").DummyRuleMap}
 */
export const reactDoctorFreeTier = {
  "react-doctor/anchor-target-exists": "warn",
  /* 全仓只 1 处命中、落在 `src/**` 之外；本批只判 `src/**` ⇒ 对判决面是 0 命中。 */
  "react-doctor/no-async-event-handler-without-reentry-guard": "warn",
  "react-doctor/aria-braille-equivalent": "warn",
  "react-doctor/base-ui-dialog-popup-requires-title": "warn",
  "react-doctor/base-ui-field-requires-label": "warn",
  "react-doctor/data-table-requires-accessible-name": "warn",
  "react-doctor/details-requires-summary": "warn",
  "react-doctor/dialog-has-accessible-name": "warn",
  "react-doctor/empty-table-header": "warn",
  "react-doctor/fieldset-requires-legend": "warn",
  "react-doctor/html-xml-lang-mismatch": "warn",
  "react-doctor/iframe-title-unique": "warn",
  "react-doctor/loading-action-preserves-trigger": "warn",
  "react-doctor/no-arbitrary-px-font-size": "warn",
  "react-doctor/no-aria-hidden-on-body": "error",
  "react-doctor/no-aria-invalid-without-description": "warn",
  "react-doctor/no-assertive-status": "warn",
  "react-doctor/no-autoplay-without-muted": "warn",
  "react-doctor/no-blocked-paste": "error",
  "react-doctor/no-controlled-selection-focus-effect": "warn",
  "react-doctor/no-crushed-letter-spacing": "warn",
  "react-doctor/no-duplicate-static-id-reference": "error",
  "react-doctor/no-focus-in-animation-completion-handler": "warn",
  "react-doctor/no-focusable-content-in-aria-hidden": "warn",
  "react-doctor/no-focusable-content-in-role-text": "warn",
  "react-doctor/no-inert-pointer-affordance": "warn",
  "react-doctor/no-invalid-progress-range": "error",
  "react-doctor/no-low-contrast-inline-style": "warn",
  "react-doctor/no-multiple-main-landmarks": "warn",
  "react-doctor/no-multiple-unlabeled-navigation-landmarks": "warn",
  "react-doctor/no-nonresizable-textarea": "warn",
  "react-doctor/no-overwide-text-measure": "warn",
  "react-doctor/no-pointer-disabled-enabled-control": "warn",
  "react-doctor/no-presentation-role-conflict": "warn",
  "react-doctor/no-reduced-motion-content-removal": "warn",
  "react-doctor/no-responsive-hidden-accessible-name": "warn",
  "react-doctor/no-server-side-image-map": "warn",
  "react-doctor/no-skipped-heading-level": "warn",
  "react-doctor/no-smooth-scroll-without-reduced-motion": "warn",
  "react-doctor/no-tight-body-leading": "warn",
  "react-doctor/no-transitioned-composite-widget-state": "warn",
  "react-doctor/no-transitioned-focus-ring": "warn",
  "react-doctor/no-undersized-icon-button": "warn",
  "react-doctor/no-uninformative-aria-label": "warn",
  "react-doctor/radio-input-missing-name": "warn",
  "react-doctor/role-button-requires-complete-keyboard-activation": "warn",
  "react-doctor/shadcn-dialog-content-requires-title": "warn",
  "react-doctor/shadcn-form-item-requires-label": "warn",
  "react-doctor/no-legacy-class-lifecycles": "error",
  "react-doctor/no-legacy-context-api": "error",
  "react-doctor/no-nested-component-definition": "error",
  "react-doctor/no-react-dom-deprecated-apis": "warn",
  "react-doctor/no-react19-deprecated-apis": "warn",
  "react-doctor/no-render-in-render": "warn",
  "react-doctor/base-ui-tabs-tab-requires-list": "warn",
  "react-doctor/class-component-missing-component-will-unmount-teardown": "warn",
  "react-doctor/debounce-no-cleanup": "warn",
  "react-doctor/effect-listener-cleanup-mismatch": "error",
  "react-doctor/effect-listener-cleanup-reference-mismatch": "error",
  "react-doctor/effect-observer-needs-disconnect": "error",
  "react-doctor/effect-raf-loop-needs-cancel": "warn",
  "react-doctor/effect-remove-listener-inline-handler": "error",
  "react-doctor/form-control-requires-name": "warn",
  "react-doctor/hook-import-rename-loses-use-prefix": "warn",
  "react-doctor/html-label-has-single-control": "warn",
  "react-doctor/html-no-nested-form": "warn",
  "react-doctor/jsx-numeric-and-leaked-render": "warn",
  "react-doctor/nextjs-async-dynamic-api-not-awaited": "error",
  "react-doctor/nextjs-metadata-url-consistency": "warn",
  "react-doctor/no-arithmetic-on-optional-chained-operand": "warn",
  "react-doctor/no-array-find-result-member-access-without-guard": "warn",
  "react-doctor/no-array-index-deref-without-bounds-or-empty-guard": "warn",
  "react-doctor/no-async-effect-callback": "warn",
  "react-doctor/no-boolean-toggle-without-functional-update": "warn",
  "react-doctor/no-broken-image-source": "warn",
  "react-doctor/no-call-component-as-function": "warn",
  "react-doctor/no-clipped-overlay": "warn",
  "react-doctor/no-collapse-request-error-to-empty-state": "warn",
  "react-doctor/no-collapsed-literal-or-chain-as-value": "warn",
  "react-doctor/no-controlled-input-value-without-state-update": "warn",
  "react-doctor/no-create-object-url-in-render": "warn",
  "react-doctor/no-create-ref-in-function-component": "warn",
  "react-doctor/no-deprecated-keyboard-event-keycode-which": "warn",
  "react-doctor/no-effect-wrapper-discards-callback-cleanup-return": "warn",
  "react-doctor/no-fill-map-element-as-key": "warn",
  "react-doctor/no-fixed-inside-transformed-ancestor": "warn",
  "react-doctor/no-floating-then-in-jsx-handler": "warn",
  "react-doctor/no-indeterminate-attribute": "warn",
  "react-doctor/no-inert-sticky-position": "warn",
  "react-doctor/no-match-media-in-state-initializer": "warn",
  "react-doctor/no-mixed-srcset-descriptors": "warn",
  "react-doctor/no-mutate-queried-dom-node-in-component": "warn",
  "react-doctor/no-mutate-then-set-or-return-same-reference": "warn",
  "react-doctor/no-mutating-array-method-on-prop-or-hook-result": "warn",
  "react-doctor/no-non-literal-selector-query-without-try-catch": "warn",
  "react-doctor/no-non-null-assertion-on-maybe-undefined-result": "warn",
  "react-doctor/no-nondeterministic-id-value-in-render-body": "warn",
  "react-doctor/no-nullish-coalescing-arithmetic-precedence": "warn",
  "react-doctor/no-object-keys-values-entries-on-maybe-undefined": "warn",
  "react-doctor/no-object-or-array-coerced-to-string-in-template-literal": "warn",
  "react-doctor/no-passive-request-owner-ref": "warn",
  "react-doctor/no-predicate-function-reference-in-boolean-position": "warn",
  "react-doctor/no-promise-then-side-effect-in-effect-without-catch": "warn",
  "react-doctor/no-spread-props-over-defaults-clobbers-with-undefined": "warn",
  "react-doctor/no-stale-timer-ref": "warn",
  "react-doctor/no-string-false-on-boolean-attribute": "warn",
  "react-doctor/no-unescaped-dynamic-string-in-regexp": "warn",
  "react-doctor/no-unguarded-numeric-input-parse": "warn",
  "react-doctor/no-unguarded-throwing-parse-call": "warn",
  "react-doctor/no-unowned-async-error-clear": "warn",
  "react-doctor/no-unsafe-json-parse": "warn",
  "react-doctor/no-whole-object-default-losing-per-key-defaults": "warn",
  "react-doctor/no-whole-object-dep-with-member-reads": "warn",
  "react-doctor/pointer-capture-needs-cancel-handler": "warn",
  "react-doctor/shadcn-command-item-state-variant-requires-value": "warn",
  "react-doctor/shadcn-input-group-no-raw-controls": "warn",
  "react-doctor/shadcn-tabs-trigger-requires-list": "warn",
  "react-doctor/tanstack-form-on-submit-requires-prevent-default": "warn",
  "react-doctor/tanstack-table-no-unstable-data-or-columns": "warn",
  "react-doctor/waapi-animation-in-render": "error",
  "react-doctor/web-animation-offsets-valid": "error",
  "react-doctor/no-barrel-import": "warn",
  "react-doctor/no-dynamic-import-path": "warn",
  "react-doctor/no-full-lodash-import": "warn",
  "react-doctor/no-moment": "warn",
  "react-doctor/no-undeferred-third-party": "warn",
  "react-doctor/prefer-dynamic-import": "warn",
  "react-doctor/use-lazy-motion": "warn",
  "react-doctor/client-passive-event-listeners": "warn",
  "react-doctor/html-no-invalid-paragraph-child": "warn",
  "react-doctor/html-no-invalid-table-nesting": "warn",
  "react-doctor/html-no-nested-interactive": "warn",
  "react-doctor/no-prevent-default": "warn",
  "react-doctor/no-random-key": "error",
  "react-doctor/no-uncontrolled-input": "warn",
  "react-doctor/rendering-svg-precision": "warn",
  "react-doctor/no-disabled-zoom": "error",
  "react-doctor/no-gray-on-colored-background": "warn",
  "react-doctor/no-inline-bounce-easing": "warn",
  "react-doctor/no-long-transition-duration": "warn",
  "react-doctor/no-outline-none": "warn",
  "react-doctor/ink-ctrl-c-handler-requires-exit-option": "error",
  "react-doctor/ink-no-bare-process-exit": "error",
  "react-doctor/ink-no-direct-raw-mode": "error",
  "react-doctor/ink-no-dom-host-elements": "error",
  "react-doctor/ink-no-dom-router": "error",
  "react-doctor/ink-no-focus-in-render": "error",
  "react-doctor/ink-no-layout-inside-text": "error",
  "react-doctor/ink-no-live-hooks-in-render-to-string": "error",
  "react-doctor/ink-no-measure-element-in-render": "error",
  "react-doctor/ink-no-multiple-static": "warn",
  "react-doctor/ink-no-raw-text": "error",
  "react-doctor/ink-no-repeated-render": "error",
  "react-doctor/ink-prefer-use-animation": "warn",
  "react-doctor/ink-prefer-use-paste": "warn",
  "react-doctor/ink-static-is-append-only": "warn",
  "react-doctor/ink-static-requires-key": "error",
  "react-doctor/ink-use-reactive-window-size": "warn",
  "react-doctor/ink-use-string-width-for-cursor": "warn",
  "react-doctor/ink-use-suspend-terminal": "error",
  "react-doctor/ink-valid-aria-semantics": "error",
  "react-doctor/jotai-derived-atom-returns-fresh-object": "warn",
  "react-doctor/jotai-select-atom-in-render-body": "error",
  "react-doctor/jotai-tq-use-raw-query-atom": "warn",
  "react-doctor/js-async-reduce-without-awaited-acc": "warn",
  "react-doctor/js-batch-dom-css": "warn",
  "react-doctor/js-cache-storage": "warn",
  "react-doctor/js-hoist-intl": "warn",
  "react-doctor/js-hoist-regexp": "warn",
  "react-doctor/js-length-check-first": "warn",
  "react-doctor/js-min-max-loop": "warn",
  "react-doctor/motion-animate-presence-must-outlive-child": "warn",
  "react-doctor/motion-animate-presence-requires-key": "warn",
  "react-doctor/motion-animate-presence-wait-single-child": "warn",
  "react-doctor/motion-create-in-render": "warn",
  "react-doctor/motion-drag-axis-constraint-mismatch": "warn",
  "react-doctor/motion-imperative-animation-in-render": "error",
  "react-doctor/motion-keyframe-times-mismatch": "error",
  "react-doctor/motion-layout-on-inline-element": "warn",
  "react-doctor/motion-unstable-layout-id-in-iteration": "warn",
  "react-doctor/motion-use-transform-range-length": "error",
  "react-doctor/motion-value-constructor-in-render": "warn",
  "react-doctor/motion-value-subscription-in-render": "error",
  "react-doctor/no-conflicting-spring-options": "warn",
  "react-doctor/no-static-motion-config-never": "warn",
  "react-doctor/no-auto-scrolling-content": "warn",
  "react-doctor/no-deprecated-tailwind-class": "warn",
  "react-doctor/no-dynamic-tailwind-class-fragment": "warn",
  "react-doctor/no-excessive-font-families": "warn",
  "react-doctor/no-inline-hoc-on-component": "warn",
  "react-doctor/no-layout-shifting-interaction-state": "warn",
  "react-doctor/no-mixed-icon-libraries": "warn",
  "react-doctor/no-redundant-title-tooltip": "warn",
  "react-doctor/no-svg-currentcolor-with-fill-class": "warn",
  "react-doctor/prefer-tabular-numeric-data": "warn",
  "react-doctor/prefer-truncate-shorthand": "warn",
  "react-doctor/require-autoplay-video-poster": "warn",
  "react-doctor/context-provider-value-from-unmemoized-local-literal": "warn",
  "react-doctor/no-create-object-url-without-revoke": "warn",
  "react-doctor/no-document-write": "warn",
  "react-doctor/no-ease-in-motion": "warn",
  "react-doctor/no-img-lazy-with-high-fetchpriority": "warn",
  "react-doctor/no-spread-accumulator-in-reduce": "warn",
  "react-doctor/no-srcset-without-sizes": "warn",
  "react-doctor/no-sync-xhr": "warn",
  "react-doctor/no-unbounded-animation-frame-loop": "warn",
  "react-doctor/no-unthrottled-scroll-mutation": "warn",
  "react-doctor/prefer-motion-transform-property": "warn",
  "react-doctor/nextjs-error-boundary-missing-use-client": "error",
  "react-doctor/nextjs-global-error-missing-html-body": "error",
  "react-doctor/nextjs-image-missing-sizes": "warn",
  "react-doctor/nextjs-missing-metadata": "warn",
  "react-doctor/nextjs-no-a-element": "warn",
  "react-doctor/nextjs-no-client-fetch-for-server-data": "warn",
  "react-doctor/nextjs-no-client-side-redirect": "warn",
  "react-doctor/nextjs-no-default-export-in-route-handler": "error",
  "react-doctor/nextjs-no-edge-og-runtime": "warn",
  "react-doctor/nextjs-no-font-link": "warn",
  "react-doctor/nextjs-no-head-import": "error",
  "react-doctor/nextjs-no-native-script": "warn",
  "react-doctor/nextjs-no-redirect-in-try-catch": "warn",
  "react-doctor/nextjs-no-script-in-head": "error",
  "react-doctor/nextjs-no-use-search-params-without-suspense": "warn",
  "react-doctor/nextjs-no-vercel-og-import": "warn",
  "react-doctor/rn-animation-reaction-as-derived": "warn",
  "react-doctor/rn-bottom-sheet-no-ignored-scroll-prop": "warn",
  "react-doctor/rn-bottom-sheet-no-state-in-on-animate": "warn",
  "react-doctor/rn-bottom-sheet-use-integrated-scrollable": "warn",
  "react-doctor/rn-detox-missing-await": "warn",
  "react-doctor/rn-list-callback-per-row": "warn",
  "react-doctor/rn-list-data-mapped": "warn",
  "react-doctor/rn-list-missing-estimated-item-size": "warn",
  "react-doctor/rn-list-recyclable-without-types": "warn",
  "react-doctor/rn-no-deep-imports": "warn",
  "react-doctor/rn-no-deprecated-modules": "error",
  "react-doctor/rn-no-falsy-and-render": "error",
  "react-doctor/rn-no-image-children": "error",
  "react-doctor/rn-no-inline-flatlist-renderitem": "warn",
  "react-doctor/rn-no-inline-object-in-list-item": "warn",
  "react-doctor/rn-no-legacy-expo-packages": "warn",
  "react-doctor/rn-no-legacy-shadow-styles": "warn",
  "react-doctor/rn-no-raw-text": "error",
  "react-doctor/rn-no-renderitem-key": "warn",
  "react-doctor/rn-no-scroll-state": "error",
  "react-doctor/rn-no-scrollview-mapped-list": "warn",
  "react-doctor/rn-platform-shaking-use-direct-import": "warn",
  "react-doctor/rn-pressable-shared-value-mutation": "warn",
  "react-doctor/rn-reanimated-4-no-legacy-spring-thresholds": "warn",
  "react-doctor/rn-reanimated-4-no-removed-api": "warn",
  "react-doctor/rn-reanimated-4-use-worklets-scheduler": "warn",
  "react-doctor/rn-scrollview-dynamic-padding": "warn",
  "react-doctor/rn-scrollview-flex-in-content-container": "warn",
  "react-doctor/rn-style-prefer-boxshadow": "warn",
  "react-doctor/no-global-css-variable-animation": "error",
  "react-doctor/no-inline-prop-on-memo-component": "warn",
  "react-doctor/no-large-animated-blur": "warn",
  "react-doctor/no-layout-property-animation": "error",
  "react-doctor/no-permanent-will-change": "warn",
  "react-doctor/no-transition-all": "warn",
  "react-doctor/no-usememo-simple-expression": "warn",
  "react-doctor/prefer-stable-empty-fallback": "warn",
  "react-doctor/rendering-hoist-jsx": "warn",
  "react-doctor/rendering-hydration-mismatch-time": "warn",
  "react-doctor/rendering-script-defer-async": "warn",
  "react-doctor/rerender-derived-state-from-hook": "warn",
  "react-doctor/rerender-memo-before-early-return": "warn",
  "react-doctor/rerender-transitions-scroll": "warn",
  "react-doctor/active-static-asset": "warn",
  "react-doctor/agent-tool-capability-risk": "warn",
  "react-doctor/artifact-baas-authority-surface": "warn",
  "react-doctor/artifact-env-leak": "error",
  "react-doctor/artifact-secret-leak": "error",
  "react-doctor/auth-token-in-web-storage": "warn",
  "react-doctor/build-pipeline-secret-boundary": "warn",
  "react-doctor/clickjacking-redirect-risk": "warn",
  "react-doctor/command-execution-input-risk": "error",
  "react-doctor/cors-cookie-trust-risk": "warn",
  "react-doctor/dangerous-html-sink": "warn",
  "react-doctor/git-provider-url-injection-risk": "warn",
  "react-doctor/import-metadata-execution-risk": "error",
  "react-doctor/insecure-crypto-risk": "warn",
  "react-doctor/insecure-session-cookie": "warn",
  "react-doctor/jwt-insecure-verification": "error",
  "react-doctor/key-lifecycle-risk": "error",
  "react-doctor/local-rpc-native-bridge-risk": "warn",
  "react-doctor/mcp-tool-capability-risk": "warn",
  "react-doctor/mdx-ssr-execution-risk": "warn",
  "react-doctor/no-path-prefix-containment": "warn",
  "react-doctor/no-secrets-in-client-code": "warn",
  "react-doctor/nosql-injection-risk": "warn",
  "react-doctor/package-metadata-secret": "warn",
  "react-doctor/path-traversal-risk": "warn",
  "react-doctor/plugin-update-trust-risk": "warn",
  "react-doctor/postmessage-origin-risk": "warn",
  "react-doctor/public-debug-artifact": "warn",
  "react-doctor/public-env-secret-name": "warn",
  "react-doctor/raw-sql-injection-risk": "warn",
  "react-doctor/react-markdown-unsanitized-raw-html": "warn",
  "react-doctor/repository-secret-file": "error",
  "react-doctor/request-body-mass-assignment": "warn",
  "react-doctor/secret-in-fallback": "error",
  "react-doctor/svg-filter-clickjacking-risk": "warn",
  "react-doctor/tenant-static-proxy-risk": "warn",
  "react-doctor/unsafe-json-in-html": "warn",
  "react-doctor/untrusted-redirect-following": "warn",
  "react-doctor/url-prefilled-privileged-action": "warn",
  "react-doctor/webhook-signature-risk": "warn",
  "react-doctor/window-open-without-noopener": "warn",
  "react-doctor/server-after-nonblocking": "warn",
  "react-doctor/server-auth-actions": "error",
  "react-doctor/server-cache-with-object-literal": "warn",
  "react-doctor/server-dedup-props": "warn",
  "react-doctor/server-fetch-without-revalidate": "warn",
  "react-doctor/server-no-mutable-module-state": "error",
  "react-doctor/advanced-event-handler-refs": "warn",
  "react-doctor/no-create-context-in-render": "error",
  "react-doctor/no-create-store-in-render": "error",
  "react-doctor/no-derived-state": "warn",
  "react-doctor/no-derived-state-effect": "warn",
  "react-doctor/no-direct-state-mutation": "warn",
  "react-doctor/no-effect-chain": "warn",
  "react-doctor/no-effect-event-handler": "warn",
  "react-doctor/no-effect-event-in-deps": "error",
  "react-doctor/no-effect-with-fresh-deps": "error",
  "react-doctor/no-event-handler": "warn",
  "react-doctor/no-event-trigger-state": "warn",
  "react-doctor/no-fetch-in-effect": "warn",
  "react-doctor/no-initialize-state": "warn",
  "react-doctor/no-mirror-prop-effect": "warn",
  "react-doctor/no-mutable-in-deps": "error",
  "react-doctor/no-mutating-reducer-state": "error",
  "react-doctor/no-prop-callback-in-effect": "warn",
  "react-doctor/no-reset-all-state-on-prop-change": "warn",
  "react-doctor/no-self-updating-effect": "warn",
  "react-doctor/no-set-state-in-render": "warn",
  "react-doctor/prefer-use-effect-event": "warn",
  "react-doctor/prefer-use-sync-external-store": "warn",
  "react-doctor/prefer-useReducer": "warn",
  "react-doctor/redux-useselector-inline-derivation": "warn",
  "react-doctor/redux-useselector-returns-new-collection": "warn",
  "react-doctor/rerender-defer-reads-hook": "warn",
  "react-doctor/rerender-dependencies": "error",
  "react-doctor/rerender-functional-setstate": "warn",
  "react-doctor/rerender-lazy-state-init": "warn",
  "react-doctor/query-destructure-result": "error",
  "react-doctor/query-floating-mutate-async": "warn",
  "react-doctor/query-mutation-missing-invalidation": "warn",
  "react-doctor/query-no-mutation-in-effect-as-read": "warn",
  "react-doctor/query-no-query-in-effect": "warn",
  "react-doctor/query-no-rest-destructuring": "warn",
  "react-doctor/query-no-usequery-for-mutation": "warn",
  "react-doctor/query-no-void-query-fn": "warn",
  "react-doctor/query-stable-query-client": "warn",
  "react-doctor/tanstack-start-get-mutation": "warn",
  "react-doctor/tanstack-start-loader-parallel-fetch": "warn",
  "react-doctor/tanstack-start-missing-head-content": "warn",
  "react-doctor/tanstack-start-missing-scripts": "warn",
  "react-doctor/tanstack-start-no-anchor-element": "warn",
  "react-doctor/tanstack-start-no-dynamic-server-fn-import": "error",
  "react-doctor/tanstack-start-no-navigate-in-render": "warn",
  "react-doctor/tanstack-start-no-secrets-in-loader": "error",
  "react-doctor/tanstack-start-no-use-server-in-handler": "error",
  "react-doctor/tanstack-start-no-useeffect-fetch": "warn",
  "react-doctor/tanstack-start-redirect-in-try-catch": "warn",
  "react-doctor/tanstack-start-route-property-order": "error",
  "react-doctor/tanstack-start-server-fn-method-order": "error",
  "react-doctor/tanstack-start-server-fn-validate-input": "warn",
  "react-doctor/no-document-start-view-transition": "warn",
  "react-doctor/no-flush-sync": "warn",
  "react-doctor/zod-v4-no-deprecated-error-apis": "warn",
  "react-doctor/zod-v4-no-deprecated-error-customization": "warn",
  "react-doctor/zustand-no-fresh-selector-result": "error",
  "react-doctor/zustand-no-get-during-initialization": "error",
  "react-doctor/zustand-no-mutating-state": "error",
  "react-doctor/zustand-no-whole-store-destructure": "warn",
};

/**
 * 「全规则档」三批的 override 块（文件面 + 规则清单）。
 *
 * 为什么整块放这里而不是留在 `oxlint.parity.config.mjs`：那份配置已经顶到基础设施层
 * 900 行硬闸（`check-infra-file-size.cjs` R5 / 规范 §12.6），加完本批是 912 行 ——
 * 闸给的出口只有一条：拆。拆法仍按职责：这里全是**纯数据**（两行 glob + 两份清单）。
 *
 * 两块的文件面**故意不同**：
 *
 * · 免费档 10 条是 oxlint 原生规则，全仓扫一遍的成本可忽略 ⇒ 判全脸；
 * · react-doctor 那 374 条是 jsPlugin 规则（每文件每条跑一次 `create`），判的本来就是
 *   应用代码形态（react-query / zustand / zod / a11y / 组件结构）—— 这族规则自己就按
 *   「文件里有没有 import 那个库」短路（插件内 \`requires\` 门），\`tests\` / \`e2e\` /
 *   \`scripts\` 里 0 命中是常态，把 2000 多份测试与脚本算进去只买时间成本。
 *
 * 成本读数（同日交替 A/B：同一时段剥掉 react-doctor 那一块 vs 保留，各跑一遍）：
 * \`72.3s → 85.7s\`（+13.4s）。**别信单点绝对值**：同一天同一份配置在不同时段的读数
 * 从 35.7s 到 211s 都出现过（机器上有别的负载），所以这条只按配对差看。
 */
export const fullRulesetOverrides = [
  { files: ["**/*.{ts,tsx,js,jsx,mjs,cjs}"], rules: fullRulesetFreeTier },
  { files: ["src/**/*.{ts,tsx,js,jsx,mjs,cjs}"], rules: reactDoctorFreeTier },
  /* 55 条有存量的「本体 + 逐字路径挂账」（`./oxlint-react-doctor-ledger.mjs` 的
   * `reactDoctorLedgerBody`，本体补开）：本体先开给 `src/**` 新代码，逐字路径 `off` 后豁免存量。 */
  ...reactDoctorLedgerBody,
];

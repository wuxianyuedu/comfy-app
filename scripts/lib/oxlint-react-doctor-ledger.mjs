/**
 * react-doctor 那 55 条**有存量**规则的「本体 + 逐字路径挂账」（本体补开）。
 *
 * 口径与 T1 语义规则批、B5 清账批同一条：**规则开给新代码，存量按逐字文件路径豁免**。
 * 名单里全是路径字面量、不用 glob —— 新增文件**不自动继承**豁免，这是刻意的。清一份
 * 就从对应那行删掉。
 *
 * 为什么本体与挂账住同一份：原挂账落地时把挂账块写成了 `files + rules: off` 的
 * override，却漏了「规则本体开在 `src/**` 档」这一步 —— override 不会自己把规则开起来，
 * 于是 55 条挂账成了永远匹配不到诊断的死豁免（判决面 820 / 875，这 55 条从未启用）。
 * 这里把本体按预设 `oxlint-config-awesomeness@4.7.1` +
 * `oxlint-plugin-react-doctor@0.9.23` 的 severity 照抄补开（48 warn + 7 error；
 * `pnpm lint` 带 `--deny-warnings`，两档在判决口同效），与 `reactDoctorFreeTier`
 * 同为静态快照，升级这两个包时一起重跑探针，不悄悄变宽。
 *
 * `reactDoctorLedgerBody` 的**顺序是契约**：本体块先开给 `src/**` 新代码，三份
 * 逐字路径 `off` 挂账排在其后豁免存量（oxlint 后写的 override 覆盖先写的）。
 * 确定性用例见 `tests/oxlint-react-doctor-ledger.test.ts`：挂账每条在判决面必须至少
 * 有一处非 off（否则又是死豁免），且每条挂账路径都在盘上。
 *
 * 逐条处数 / 份数、为什么这批不开（阈值档要先拍阈值）见
 * `docs/audits/2026-11-04-oxlint-t1-burndown.md` 的 §4.3 / §4.4。
 *
 * 纯数据（除拼装三份分份外零逻辑）；由 `scripts/lib/oxlint-full-ruleset-batch.mjs` 的
 * `fullRulesetOverrides` 拼进判决面。
 */
import { reactDoctorLedgerOverridesPart as part1 } from "./oxlint-react-doctor-ledger-p1.mjs";
import { reactDoctorLedgerOverridesPart as part2 } from "./oxlint-react-doctor-ledger-p2.mjs";
import { reactDoctorLedgerOverridesPart as part3 } from "./oxlint-react-doctor-ledger-p3.mjs";

const SRC_GLOB = "src/**/*.{ts,tsx,js,jsx,mjs,cjs}";

/** 55 条本体（severity 照抄预设，48 warn + 7 error）。
 * @type {import("oxlint").DummyRuleMap} */
export const reactDoctorLedgerRules = {
  "react-doctor/js-combine-iterations": "warn",
  "react-doctor/no-giant-component": "warn",
  "react-doctor/js-set-map-lookups": "warn",
  "react-doctor/no-cramped-container-padding": "warn",
  "react-doctor/shadcn-icon-button-requires-label": "warn",
  "react-doctor/server-sequential-independent-await": "warn",
  "react-doctor/prefer-module-scope-pure-function": "warn",
  "react-doctor/js-index-maps": "warn",
  "react-doctor/js-flatmap-filter": "warn",
  "react-doctor/rerender-lazy-ref-init": "warn",
  "react-doctor/no-pass-data-to-parent": "warn",
  "react-doctor/no-fetch-response-used-without-status-check": "warn",
  "react-doctor/no-adjust-state-on-prop-change": "error",
  "react-doctor/no-tiny-text": "warn",
  "react-doctor/no-json-parse-stringify-clone": "warn",
  "react-doctor/no-all-caps-body-text": "warn",
  "react-doctor/no-side-effect-in-state-updater-function": "warn",
  "react-doctor/no-small-form-control-text": "warn",
  "react-doctor/no-inline-exhaustive-style": "warn",
  "react-doctor/no-img-without-dimensions": "warn",
  "react-doctor/server-hoist-static-io": "warn",
  "react-doctor/no-impure-state-updater": "error",
  "react-doctor/prefer-module-scope-static-value": "warn",
  "react-doctor/no-pass-live-state-to-parent": "warn",
  "react-doctor/no-ref-current-in-render": "error",
  "react-doctor/async-parallel": "warn",
  "react-doctor/zod-v4-no-deprecated-schema-apis": "warn",
  "react-doctor/effect-needs-cleanup": "error",
  "react-doctor/no-loading-flag-reset-outside-finally": "warn",
  "react-doctor/no-placeholder-only-field": "warn",
  "react-doctor/rerender-memo-with-default-value": "warn",
  "react-doctor/no-locale-format-in-render": "warn",
  "react-doctor/no-prop-callback-in-render": "error",
  "react-doctor/js-cache-property-access": "warn",
  "react-doctor/rendering-hydration-no-flicker": "warn",
  "react-doctor/no-hover-only-reveal": "warn",
  "react-doctor/no-ungated-tailwind-animation": "warn",
  "react-doctor/no-redundant-display-class": "warn",
  "react-doctor/no-eager-new-in-use-state-initializer": "warn",
  "react-doctor/zod-v4-prefer-top-level-string-formats": "warn",
  "react-doctor/no-enter-submit-without-ime-composition-guard": "warn",
  "react-doctor/rendering-conditional-render": "warn",
  "react-doctor/no-layout-transition-inline": "warn",
  "react-doctor/no-set-state-after-await-in-effect": "warn",
  "react-doctor/no-derived-useState": "warn",
  "react-doctor/no-unguarded-browser-global-in-render-or-hook-init": "warn",
  "react-doctor/no-hydration-branch-on-browser-global": "error",
  "react-doctor/no-invisible-focus-control": "warn",
  "react-doctor/no-tailwind-layout-transition": "warn",
  "react-doctor/rerender-state-only-in-handlers": "warn",
  "react-doctor/no-chain-state-updates": "warn",
  "react-doctor/nextjs-no-side-effect-in-get-handler": "error",
  "react-doctor/prefer-dvh-over-vh": "warn",
  "react-doctor/no-unguarded-browser-global-at-module-scope": "warn",
  "react-doctor/async-defer-await": "warn",
};

/** @param {{files: Array<string>, rules: import("oxlint").DummyRuleMap, expiresOn: string}} block */
const toConfigOverride = (block) => ({ files: block.files, rules: block.rules });

/** 合并后的三份挂账块（口径与拆份理由见文件头；每份文件只装数据）。
 * 导出给 oxlint 配置时去掉 expiresOn（oxlint 会拒绝未知字段）。
 * @type {Array<{files: Array<string>, rules: import("oxlint").DummyRuleMap}>} */
export const reactDoctorLedgerOverrides = [...part1, ...part2, ...part3].map(toConfigOverride);

/** 本体 + 挂账：本体先开、逐字路径 `off` 后豁免（顺序是契约，见文件头）。
 * @type {Array<{files: Array<string>, rules: import("oxlint").DummyRuleMap}>} */
export const reactDoctorLedgerBody = [
  { files: [SRC_GLOB], rules: reactDoctorLedgerRules },
  ...reactDoctorLedgerOverrides,
];

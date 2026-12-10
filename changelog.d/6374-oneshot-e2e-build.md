## Fixed

- **单跑 E2E 补生产构建前置（#6374）**：`.github/workflows/oneshot-e2e.yml` 声明 `COMFY_E2E_SERVER: "start"`，但 step 清单漏了 `生产构建` ⇒ 新 runner 的 `.next` 为空，`pnpm start` 必红在 `Could not find a production build`，`runtime-budget` 永远到不了。补上 `node scripts/ci/ci-daily-build.mjs`（与 daily / 单跑 build 同一入口），并让 `tests/no-platform-ci-config.test.ts` 同时钉 oneshot-e2e 的「生产构建 → 全量E2E」顺序。

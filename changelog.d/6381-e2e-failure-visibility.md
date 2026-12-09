## Added

- **单跑 E2E 的失败 spec 可见 + 单 spec 取数（#6381）**：`oneshot-e2e.yml` 增加可选 `spec` 输入（经 `COMFY_E2E_SPEC` 透传，只跑一个 spec 时不记全量账）；失败时写 Playwright JSON 报告，由 `scripts/e2e/summarize-playwright-failures.mjs` 转成 GitHub `::error` 注解（无 token 也能从 check-run annotations 读到失败 spec），并上传 `test-results/` artifact。契约测试 `tests/e2e-failure-summary.test.ts` + `tests/no-platform-ci-config.test.ts`。

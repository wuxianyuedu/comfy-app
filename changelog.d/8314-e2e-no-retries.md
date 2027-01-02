## Fixed

- **Playwright 本地与 CI 都不再自动重试 E2E（#8314）**：`retries` 从 CI 档 `2` 收为恒 `0`，避免第一次失败、第二次通过的 flaky 用例被洗成绿色；`trace` 同步从 `on-first-retry` 改为 `retain-on-failure`，保证首次失败也留下现场。补 `tests/e2e-retry-policy.test.ts` 钉住配置，并同步 `docs/guides/ga-migration-checklist.md` G-16 的「PR 档 retries:0」口径。

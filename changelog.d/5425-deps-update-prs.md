## Added

- 依赖升级候选（ISSUE #5425）：新增 `.github/workflows/dependency-updates.yml`（每周一次，北京 04:00）
  与 `scripts/ci/ci-dependency-update-pr.mjs`（+ 纯函数层 `ci-dependency-update-model.mjs`）——
  算 `pnpm outdated` / `cargo update --dry-run` 的候选，按 `renovate.json` 的分组口径分桶，
  用 CNB 令牌在**源库**开 `chore/deps-<组>-<日期>` 分支与候选 PR（不自动合并）。
  镜像仓的 Dependabot version updates 开关产出的 PR 合不回 CNB（镜像单向跟住），所以这一格
  反过来做：镜像仓跑判据、源库开 PR。`PRODUCTION-GAPS` C1 同批改为「自动升级已在场」。

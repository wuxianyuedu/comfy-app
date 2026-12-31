## Changed

- CNB PR 判决链收敛为唯一一条 `质量门禁` 流水线：两格有序阶段 `GitHub 镜像同步` → `GA 判决回读`，删除独立 `GitHub 镜像同步（自托管临时）` 流水线与 `api_trigger_ga_verdict` 回调流水线；`.ci-gate-registry` 同步门格总账。
- GA `pr-gate.yml` 将原 `typecheck-db-format` 并入 `static-gates`（现为 `static-gates` / `test-gates` / `heavy-gates` 三格判据），原 `ga-verdict-callback` 改为只做日志 relay 的 `pr-failure-comment`。
- 判红汇总评论追加复跑与聚合诊断入口；新增 `pnpm ship --explain [pr:N|分支名]` 统一只读诊断命令（先走 `--status`，仅判红时补 `--diagnose` 与 `--gh-logs --brief`）。
- 同步更新 CI 流程文档、规范现状表、`.cnb.yml` 说明注释与相关测试夹具；`ci-github-verdict-read` 轮询预算调整为 70m。

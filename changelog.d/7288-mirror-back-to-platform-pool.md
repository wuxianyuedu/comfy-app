## Changed

- 两条镜像出口恢复到平台池执行（核时配额窗口结束后按回退留档恢复）：PR 档重新拆成独立流水线 `GitHub 镜像同步（平台池）`（`runner.tags: [cnb:arch:amd64]` + `cpus: 1` + `docker.build`，stage 名仍是 `GitHub 镜像同步`，锁 `mirror-pr-$CNB_PULL_REQUEST_IID`），push 档 `GitHub master 镜像（自托管临时）` 换回 `GitHub master 镜像（平台池）`（`--master` 不派发）。两处 `script:` 摘掉 PowerShell 编码前缀、cp936 外壳与本机 dev-sidecar 代理/CA 环境变量与 `GIT_SSL_NO_VERIFY`，`endStages` 立案格换回 `node scripts/ci/ci-pr-failure-issue.mjs --no-block --lane push`。
- 质量门禁仍是自托管 win 临时档，但只剩 `GA 判决回读` 一格（镜像格摘出）；`.gates` 里的 `GitHub 镜像同步` 按停用形态留原文，名字登记回 `COMFYAPP_CI_DISABLED_GATES`、总账移入 retired 段。判据面同步：`no-platform-ci-config` 的镜像出口段改回平台池形态（且钉住不带 Windows 前缀 / cp936 / 本机代理）、`ci-container-plan` 的现役档改「13 平台池 + 1 自托管」、通知文案与流程文档指向平台池流水线名。

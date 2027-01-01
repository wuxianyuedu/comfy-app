## Changed

- CNB 流水线恢复为平台池形态：`质量门禁` 与 `GitHub master 镜像（平台池）` 使用 `cnb:arch:amd64` runner、`docker.build` 与直接 node 脚本，移除开发机代理 / CA 环境变量、`GIT_SSL_NO_VERIFY=true` 与 PowerShell / cp936 包装。
- `.cnb.yml` 只读安全检查（`pnpm check:ci-yaml` 与固定结构用例）在活动配置出现本机用户目录路径或 `GIT_SSL_NO_VERIFY=true` 时判红，并同步更新相关测试、流程脚本与文档。

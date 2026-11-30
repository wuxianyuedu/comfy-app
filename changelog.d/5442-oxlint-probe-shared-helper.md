## Changed

- 三处 oxlint 探针的 `CACHE_DIR`、探针配置写入与 CLI 执行收进共享件 `tests/helpers/oxlint-probe.ts`（ISSUE #5442）：
  `tests/oxlint-policy-rules.test.ts` 与 `tests/oxlint-jsplugin-rules.test.ts` 统一走 `probeConfigPath` /
  `writeProbeConfig` / `runProbe`，「确保 `.cache` 父目录存在」只写一次；探针配置仍在仓库内（`jsPlugins`
  按配置目录解析）。补同源自证用例钉住三处写法。

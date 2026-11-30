## Fixed

- oxlint 探针在冷装后因 `node_modules/.cache` 不存在而 ENOENT（ISSUE #5434）：
  `tests/helpers/oxlint-probe.ts` 与另两处同根因的探针（`tests/oxlint-policy-rules.test.ts`、
  `tests/oxlint-jsplugin-rules.test.ts`）在写探针配置前先 `mkdirSync(CACHE_DIR, { recursive: true })`，
  让全新检出直接跑单测就能绿，不必手工建目录。探针配置仍需留在仓库内（jsPlugins 的 specifier
  按配置所在目录解析），故未改用仓外临时目录。

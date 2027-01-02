## Fixed

- `pnpm verify:changed` 的 typecheck 档改为注入 `SKIP_ENV_VALIDATION=1` 后再跑 `pnpm run typecheck`：
  typecheck 不读 `.env` 的取值，此前在无 `.env` 的干净检出 / 沙箱里会被 `src/env.js` 的
  `MissingEnvFileError` 判红，把环境前置误报成类型错误。现在这一档与受影响用例档同口径跳过
  环境校验，直接给出类型结论。

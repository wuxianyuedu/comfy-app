## Fixed

- **双引号必填值带行尾注释时不再被当成「缺」并整行覆盖成随机密钥**：`pnpm env:init` 判空
  另写了一条 `^KEY="?[^"\r\n]+"?\s*$` 正则，遇到 `BETTER_AUTH_SECRET="abc" # 注释` 这种
  「引号后还有行尾注释」的行不匹配 ⇒ 计入待补键，`fill()` 的 `^KEY=.*$` 又把整行（连注释）
  换成新随机值，已配置的 secret 被改写。现在判空统一读 `parseEnvFile` 的解析值（空串 /
  纯空白才算缺），与 `env-preflight.mjs` 的预检同一口径。
- **`parseEnvFile` 真剥行尾注释**（注释里写着剥、实现只 trim + 去成对引号）：先剥注释再去
  成对引号，`KEY="abc" # 注释` 读出 `abc`；只有「前导空白 + `#`」起算，值里的 `#` 属于值。
  剥注释的判据只有一份（`splitTrailingComment`），补值那一侧也用它留住用户写的注释。

## Changed

- 夹具抽到 `tests/helpers/env-bootstrap.ts`（`copyScriptWithRelativeClosure` / `runEnvInitIn`）：
  `tests/linux-env-bootstrap.test.ts` 已贴着 R5 收缩棘轮（基线 515 行），第二份用例不另抄一份。

## Added

- `tests/env-init-trailing-comment.test.ts`：双引号值 + 行尾注释时退出 0 且 `.env` 逐字不变；
  值确实为空时才补、行尾注释原样保留；解析器剥行尾注释（引号里的 `#` 属于值）。

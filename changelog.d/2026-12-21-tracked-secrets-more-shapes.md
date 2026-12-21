## Fixed

- **凭据形状名单补齐 8 种签发方前缀**：`check-tracked-secrets.cjs` 的 `PREFIX_SHAPES` 新增 Anthropic（`sk-ant-`）、Hugging Face（`hf_`）、GitHub OAuth 族（`gho_` / `ghu_` / `ghs_` / `ghr_`）、JWT 三段式（`eyJ…`）、智谱 GLM（32 位 hex id`.`secret）；仍只报「文件:行 + 形状名」、不回显内容。新增 `PROVIDER_KEY_SHAPES` 供应商⇄形状对照表与双向对账用例（`builtin-providers.json` 多一家不登记即红）；两处测试夹具里的假 JWT 改为按段拼接（文件文本不留完整实体）。

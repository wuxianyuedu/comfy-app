## Changed

- `pnpm ship --result` 在判红时一次给出失败精简读数（失败 job / step / 注解 / 归因 / 全量日志路径）：从判红自动回读的原文识别并存进 `.git/ship-result.json` 的独立 `failure` 字段，不受 500 行读数裁剪影响，免去二次 `pnpm ship --diagnose` / `--gh-logs --brief`；只转述原文、不改三态退码。

## Fixed

- `pnpm status:checkout` 的上游读数：非法旗标 `--abbrev-symbol` 被当成上游名、ahead/behind 恒 0/0 的问题改用 `--abbrev-ref` 读取；`rev-list --left-right --count` 的左右序（左 ahead / 右 behind）按实际语义解析（#6375）。

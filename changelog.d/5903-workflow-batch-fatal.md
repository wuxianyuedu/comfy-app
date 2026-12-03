## Fixed

- **`workflow:validate` 批量模式不再吞掉逐份输入错误**（ISSUE #5903）。坏 JSON 原来只显示“错误 0 · 警告 0 · 退出码 2”，JSON 为 `issues: []`；读取失败也没有原因。现在人读与 `--json` 都会保留 `JSON_PARSE` / `IO_READ`、`fatal` 类别和底层读取原因，文件级 `2`、批级 `1` 的既有退码不变。
- 单文件校验的输出与离线契约保持不变；工作流判据仍只有 `scripts/lib/workflow-validate.mjs` 一份，批量层只传递 CLI 输入边界的 fatal 结果。

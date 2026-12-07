## Fixed

- **`workflow:validate` 的三个 CLI 出口补齐（#6270）**：`--help` / `-h` 现在打印用法并退 0（此前被当成文件路径，报「目录不存在」）；未知 `-` 开头的旗标退 2 并点名（不再落成路径错误）；`--json` 下「目录不存在 / 不是目录 / 目录里没有 JSON」也输出一份 JSON 文档（`dir` + `fatal.code` + `files: []` + `summary`），与 #5903 修好的文件级 `JSON_PARSE` / `IO_READ` 同口径。用例 33/33。

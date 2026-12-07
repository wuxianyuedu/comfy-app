## Fixed

- **`workflow:validate --json` 的单文件读失败也输出 JSON（#6274）**：`main()` 的 `readFile` catch 此前直接写 stderr，机器读拿不到 `file` / `fatal` / `IO_READ`。现在 `--json` 下输出 `{ file, fatal: "文件读取失败", issues: [{ code: "IO_READ" }] }` 并退 2；人读文案与退码不变。补 CLI 用例 34/34。

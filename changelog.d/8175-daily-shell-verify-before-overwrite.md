## Fixed

- `scripts/devtools/fetch-daily-shell.mjs` 改为先取回并严格校验构建信息（必须是 JSON 对象，带有效 sha256 与非负整数 size，且与下载字节一致）后才原子替换 `app.exe` 与写入 `.comfy-shell-build-info.json` / 输入指纹戳记；校验失败、文件截断或构建信息缺失时退非 0，原有可用壳与旧标记保持不变，并给出可操作错误提示。
- 新增 `fetch-daily-shell-verify.mjs` 校验模块与严格校验用例，覆盖 sha256 不一致、文件截断、附件缺失与非法 JSON 时旧壳字节和旧标记不变。

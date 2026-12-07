## Fixed

- **`doctor:env --json` / `license:check --json` 的 stdout 恢复为单一 JSON 文档（#6272）**：两个入口在 `--json` 取数前设置 `COMFYAPP_ECHO_COMMANDS=0`，压掉 `>>> pnpm -v` / `>>> pnpm licenses list --json` 这类命令回显；pnpm 自己的 `$ node …` banner 由文档统一为 `pnpm --silent doctor:env --json`（或直接 `node scripts/doctor/doctor.mjs --json`）。补 doctor / license 子进程用例：`JSON.parse(stdout)` 必须成功；人读输出与退码不变。

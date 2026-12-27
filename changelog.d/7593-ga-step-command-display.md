## Fixed

- 多行 shell 步骤的首行是 `if (...)` 等控制流时，每日 / 桌包红单的「失败 step」改为取脚本片段（`shell:` / `env:` 前）里第一条实际命令（如 `pnpm tauri build`），不再显示 `Run if (...) {` 半截头；找不到实际命令时回落首行。

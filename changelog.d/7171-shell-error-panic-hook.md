## Fixed

壳级稳定性收口（B7）：`run()` 装 panic hook，panic 摘要绕过 logger 直接写入 `shell.log` / `shell-launch.log`，并把 `run/launch-status.json` 写成带 `panic: true` 的失败态（release 无控制台也能留证）；所有对前端暴露的 Tauri command 错误从 `String` 换成 `shell_error::ShellCommandError { code, message }`，提供 9 条稳定 `shell.*` 词表，前端新增 `src/lib/shell/shell-command-error.ts` 解析（兼容对象与 JSON 字符串，旧壳纯文本错误返回 null），启动页 `get_server_activity` 按 `shell.task_failed` 分支继续轮询。按取舍不引入 `thiserror` / `anyhow`；非 IPC 的 `build_tray` 与 `detached_spawn` CLI 解析保留 `String` 边界。

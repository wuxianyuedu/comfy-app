## Fixed

- **主窗远程 capability 按运行期应用 origin 精确收窄，并收窄 updater/process 最小权限（#7166）**：
  `src-tauri/capabilities/remote.json` 不再写 `http://127.0.0.1:*` / `http://localhost:*`
  通配，也不再授 `updater:default` / `process:default` 整包；文件改为惰性模板
  （`local: false`、`remote.urls: []`），由壳在 `navigate_to_app` / `navigate_when_ready` /
  `spawn_renavigate` 导航前用 Tauri 动态 ACL（`Manager::add_capability`）注入实际应用 URL
  解析后的精确 origin（scheme+host+port），并把权限收为 `updater:allow-check`、
  `updater:allow-download-and-install`、`process:allow-restart`。其他回环端口（含
  ComfyUI iframe）与其他主机不能再调用壳 IPC。判据：`src-tauri/src/lib.rs::remote_capability_tests`
  与 `tests/tauri-remote-capability.test.ts`；结论写入 `docs/standards/launch-and-build.md`
  的「应用自更新」节与 `docs/guides/PRODUCTION-GAPS.md` B1。

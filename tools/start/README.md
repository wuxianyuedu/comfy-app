# tools/start/ — 启动与初始化入口（双击用）

Windows 双击入口，逻辑在 [`../../scripts/`](../../scripts/) 同名或对应文件里
（对照表见 [tools/README.md](../README.md)）。

## 入口清单

| 入口                             | 什么时候用                                                                                                                                                                                            | 逻辑                                                                           |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `start-web.ps1`                  | 跑 Web 开发模式（控制台显示日志）                                                                                                                                                                     | `scripts/dev-launcher.ps1` → `scripts/dev-launcher.mjs`                        |
| `start-tauri.ps1`                | 双击即启动桌面壳 `src-tauri/target/release/app.exe`（秒出窗口）                                                                                                                                       | 编排由壳自己负责（`src-tauri/src/shell_launch.rs`）                            |
| `start-tauri-dev.ps1`            | 开发 Rust 壳本身（Rust 热重载，编译慢）                                                                                                                                                               | `scripts/dev-launcher.ps1 -Tauri`                                              |
| `start-desktop.ps1`              | 拿到「即开即用桌面包」的普通用户：自检 + 启动                                                                                                                                                         | 自检逻辑内联在入口里                                                           |
| `run-local.ps1`                  | 非开发人员一次性初始化（自检 node/pnpm、生成 `.env`、补依赖）                                                                                                                                         | `scripts/devtools/prepare-local-run.ps1`                                       |
| `verify-quality.ps1`             | 一键质量门禁：typecheck / eslint（零警告）/ vitest                                                                                                                                                    | `scripts/gates/quality-gate.ps1`                                               |
| `run-tests.ps1`                  | **只**跑测试，可指定文件、可 `-Full`                                                                                                                                                                  | `scripts/affected-tests/run-tests.ps1`                                         |
| `sync-lint.ps1`                  | 日常：同步依赖 + `pnpm lint`                                                                                                                                                                          | `scripts/devtools/sync-lint.ps1`                                               |
| `register-comfyapp-protocol.ps1` | 一次性：注册 `comfyapp://` 协议（HKCU，免管理员）                                                                                                                                                     | `scripts/devtools/install-comfyapp-helper.ps1`                                 |
| `storybook.ps1`                  | 起组件工作台 Storybook（http://127.0.0.1:6006），看 ui/ 组件形态与 a11y                                                                                                                               | `scripts/devtools/storybook.mjs`                                               |
| `tune-dev-drive.ps1`             | 探测开发盘（ReFS / Dev Drive）红利：实测硬链接 / 块克隆 / 稀疏文件，给动作矩阵                                                                                                                        | `scripts/dev-drive/dev-drive-tune.mjs`（指南 `docs/guides/dev-drive-refs.md`） |
| `fetch-daily-shell.ps1`          | 从 CNB 站内每日成品获取纯壳：下载 `ComfyAPP-shell.exe` → `src-tauri/target/release/app.exe`，展示同发的构建信息（构建时间 / commit / run / sha256 对账，#4056），缺快捷方式时补根目录 `Comfy APP.lnk` | `scripts/devtools/fetch-daily-shell.mjs`                                       |
| `doctor.ps1`                     | 开发期环境体检：十项三态（工具链 / 依赖与原生件 / `.env` / 库与迁移账本 / hooks / 检索 MCP / python-venv / `.mcp.json`），缺的那项附下一步；`-Fix` 做三件幂等的事（ISSUE #5448）                      | `scripts/doctor/doctor.mjs`                                                    |
| `toolbox.ps1`                    | 双击启动独立工具台（按分组列 `tools/**/*.ps1` 与精选 `pnpm` 脚本、显示注释、点选运行），并**自动用系统默认浏览器打开**（ISSUE #6293）                                                                 | `pnpm toolbox` → `tools/toolbox/server.ts`（入口只做定位 → 转交 → 收尾）       |
| `agent-index.ps1`                | 建立本地代码索引（codegraph / zvec-grep），供 MCP 语义检索；双击无参默认 `--init`（ISSUE #4585）                                                                                                      | `scripts/platform/agent-index.mjs`                                             |

## 非 Windows 平台（同一件事的跨平台入口）

`.ps1` **不是逻辑层**——启动编排的唯一实现是 `scripts/dev-launcher.mjs`，
`.ps1` 只负责「Windows 侧怎么被双击 / 被 exe 拉起」。Linux / macOS 上用同一批
`pnpm` 脚本，对照表见
[launch-and-build.md §9.5](../../docs/standards/launch-and-build.md)：

| 目的                              | Windows 双击                | Linux / macOS                                                                        |
| --------------------------------- | --------------------------- | ------------------------------------------------------------------------------------ |
| 启动开发环境                      | `start-web.ps1`             | `pnpm dev`                                                                           |
| 质量门禁（三项）                  | `verify-quality.ps1`        | `pnpm check:all`                                                                     |
| 只跑测试                          | `run-tests.ps1`             | `pnpm test:file` / `pnpm test:full`                                                  |
| 生成原文文档                      | `../docs/generate-docs.ps1` | `pnpm doc:gen`                                                                       |
| 初始化 `.env`                     | `run-local.ps1`             | `pnpm env:init`                                                                      |
| 起组件工作台                      | `storybook.ps1`             | `pnpm storybook`                                                                     |
| 探测开发盘红利并调优              | `tune-dev-drive.ps1`        | `pnpm dev:drive`                                                                     |
| 体检开发环境（十项三态 + 下一步） | `doctor.ps1`                | `pnpm doctor:env`（`pnpm run doctor` 为兼容别名；裸 `pnpm doctor` 是 pnpm 内建诊断） |
| 获取每日纯壳并补齐快捷方式        | `fetch-daily-shell.ps1`     | `pnpm fetch:daily-shell`                                                             |
| 打开独立工具台（自动开浏览器）    | `toolbox.ps1`               | `pnpm toolbox -- --open`                                                             |

## Fixed

- **workerThreads 注释与文档读数纠正（#6331）**：`next.config.js` 与 `docs/standards/launch-and-build.md` §7.0 曾写成「已把 Turbopack 插件运行时换成 workerThreads，build 88s→43s」；实际配置里从未落地该键（`dbea217c` 只加了注释），且 Next 16.5 在 Node ≥24.13.1 会按 nodejs/node#65100 自动降级回 `childProcesses`，本仓 engines 下限 26.12.1 ⇒ 那组读数今天不可复现。两处改为「历史评估、本仓不设该键、不要用 `forceWorkerThreads` 绕过」；`changelog.d/2542-*` 作为历史记录不改。

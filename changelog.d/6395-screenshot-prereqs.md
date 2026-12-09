## Fixed

- **`pnpm screenshot` 的两道一次性前置：缺件时报得清楚，文档也写全**（ISSUE #6395）。
  干净容器里第一次跑截图会连撞两道 —— 缺 `.env`（应用根本起不来）与缺
  `chromium-headless-shell`（无头档要的那件，与完整 `chromium` 是两个下载物）。
  判据本来各有各的地方（dev server 的环境预检 + e2e 的浏览器预检），但截图入口只把
  第二道露在明处：`.env` 那一格要读者自己从「应用起不来（退出码 1）+ 一段 dev server
  日志尾巴」里认出来。改动三处，判据一条没新立：
  - `scripts/devtools/screenshot.mjs` 起服务**之前**先问一次 `.env`（复用
    `env-preflight.mjs` 的 `checkEnvFile`，与 `pnpm dev` / 编排器同源），缺就念
    `pnpm env:init` 并退 2；`--help` 补上那两条一次性命令，并点明「两个下载物」；
  - `docs/guides/ui-screenshot.md` 的前置一节改成可直接照抄的两条命令 + 真实报错样例；
  - 用例钉住「帮助里有这两条前置」与 `envProblemHint` 的两个方向（缺 / 齐）。

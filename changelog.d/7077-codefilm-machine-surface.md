## Added

- **代码成片补齐 MCP / CLI 执行面（从合同一路到 mp4 路径与各镜采用版本）**：
  之前 MCP 的 `codefilm_*` 工具止于合同层（生成 / 校验 / 预览），agent 合同写好后必须
  换到界面才能入队渲染，且没有机器面查进度、取消、取回成片；CLI 也缺对应动词。现在
  MCP 新增四个薄工具，全部转调应用内已有服务端函数（不另建执行栈）：
  `codefilm_start_render`（保存 / 更新 / 复用合同并逐镜入队，立即返回 `filmId` 与各镜
  `renderId`）、`codefilm_get_status`（`wait` / `waitSeconds` 有界等待；到上限回
  `pending + timedOut` 可与真实失败分开，全部镜头完成自动合成并回 `finalVideo` 与 `path`）、
  `codefilm_cancel`（按 `filmId` 取消整片进行中渲染或按 `renderId` 取消单次）、
  `codefilm_get_film`（成片地址 / 磁盘路径 + 各镜采用版本，无采用指针回落最近成功版）。
  三个既有合同工具（生成 / 校验 / 预览）失败信封统一为 `{ ok:false, error, issues }`。
  新增 `pnpm agent:codefilm start` / `status` 两个 CLI 子命令（HTTP 调同一套 tRPC 机器面，
  支持 `--wait` / `--wait-seconds` / `--timeout`），退出码区分成功 / 失败 / 待续 / 取消；
  HTTP stdio MCP 与独立 HTTP 入口同批注入代码成片执行器，应用内 MCP 直调服务端函数。
  请求路由：`codeFilm.startRender` / `renderStatus` / `cancelFilmRender` / `filmResult`。

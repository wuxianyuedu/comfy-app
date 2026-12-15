## Added

- **代码成片 · 持久化 + 渲染历史 + 成片（P4-B）**：`codeFilm`（制片合同 + `version`，每次保存覆盖 +1）与 `codeFilmRender`（逐镜渲染历史 + `adoptedAt` 采用指针）两张表及迁移；仓储按用户归属、终态条件写（取消与完成赛跑先落地者算数）；tRPC 八个口（`saveFilm` / `listFilms` / `getFilm` / `renders` / `renderShot` / `cancelRender` / `adoptRender` / `compose`）与客户端封装；进程内串行渲染运行器（并发 1、同镜查重、驱动进度写行、取消整树回收）；`GET /api/codefilm/renders/[id]/stream` 进度 SSE（DB 轮询，不建第二套队列）；成片合成复用 `compose-ffmpeg`（concat 拼接 + ffprobe 自检时长 = 各切片之和）。本次**未接工作台界面**（P4-C）。

## Changed

- **拆文件第四刀：`src/server/film/compose-film.ts` 623 → 三份**。按职责切，`compose-film.ts`
  的公开面原样转出（`film-watch` 与两份用例的导入路径不变）。
  - `compose-ffmpeg.ts`（95 行）：ffmpeg 可用性探测（正结果长期有效、负结果 30s TTL）、
    stderr 尾部收集器、带超时与杀进程的唯一执行入口 `runFFmpeg`。
  - `compose-project-sync.ts`（87 行）：合成完成后的回写 —— 逐镜 `clipUrl` / `clipStatus`
    与 `progress` 的阶段推进，读-改-写收在同一把 per-project 内容写锁里。
  - `compose-film.ts`（477 行）：只剩 `composeFilm` 编排与两个参数解析小件
    （`dialogueOfParams` / `wordTimingsOfParams`）。
- 判据与文案逐字未改；`no-shadow` 那处是把循环变量 `fs` 改名为 `shotClip`
  （它遮蔽了顶层 `fs` 导入，读起来像「模块 fs」而实际是「一个镜头结果」）。
- 挂账名单：`max-lines` 的 1 条、`no-shadow` 的 1 处从 `compose-film.ts` 摘掉；
  `no-underscore-dangle` 的 2 处（`_ffmpegOk` / `_ffmpegProbedAt`）与
  `promise-function-async` 的 1 处（`runFFmpeg` 把 spawn 事件包成 Promise，写 `async`
  反而多一层）随代码搬到 `compose-ffmpeg.ts`，总数不变。

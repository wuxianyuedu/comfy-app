## Changed

- **拆文件第六刀：`app/api/custom-nodes/route.ts` 780 → 三份 + 入口**。
  - `custom-nodes-paths.ts`（71 行）：两条扫描根的推导（ComfyUI 安装根 → `custom_nodes` /
    `workflows`，`.env` 变量只是兼容覆盖）、路径归一化键、`绝对路径 → 摘要包` 映射、
    报告文件路径 `REPORT`。
  - `custom-nodes-discover.ts`（288 行）：子包发现的两条通道（一次性 `runDiscover` / 流式
    `runDiscoverStreaming`）与它们共用的短缓存（容量上限 + 插入序淘汰）。
  - `custom-nodes-stream-parse.ts`（220 行）：流式解析响应 —— NDJSON 输出、解释器退避链、
    看门狗整树回收。
  - `route.ts`（234 行）：只剩 `GET` / `buildGetResponse` / `POST` 的编排。

## Fixed

- `route.ts` 上四条规则的挂账在拆分后**全部成为死条目**（`max-lines`、`no-non-null-assertion`、
  `no-shadow`、`promise-function-async`），逐条删除；`no-unnecessary-condition` 3 → 1。
- **局部 `let` 的字面量收窄**：跨闭包读写的标志位（`resolved` / `handedOff` / `closed`）从裸
  `let` 改成对象属性 —— `let x = false` 会被 TS 收窄成恒假（`no-unnecessary-condition`），
  加 `: boolean` 又撞 `no-inferrable-types`。
- **删掉同函数体里的重复判活**：`if (handedOff || closed) return;` 之后的 `if (closed)` 是真冗余。
- `m[2]!` 改 `m[2] ?? ""`（正则第二组可缺）。

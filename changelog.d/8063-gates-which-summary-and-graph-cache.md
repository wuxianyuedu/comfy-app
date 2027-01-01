## Fixed

- **`pnpm gates:which` 默认只给按目录聚合的名单摘要**（P2 单的「又慢又吵」那一半）：
  过去改一个文件（实测 `src/lib/endpoints.ts`）会在一条 `名单：` 行里铺开 704 份测试路径、
  几万字符，把真正要读的门禁 / 份数 / 规范三节淹掉。现在默认输出按目录聚合的 Top 12
  （`src/components/studio 179` / `tests 159` / `src/components/workshop 57` …），其余并成
  一行「还剩 N 个目录共 M 份」；要完整名单用 `--full-list`，机读用 `--json`（整份结构化读数
  打在 stdout，`exitCode` 与退出码一致，人读那一行不混进去）。
- **受影响用例的静态 import 图加内容指纹磁盘缓存**（`scripts/affected-tests/affected-graph-cache.mjs`，
  落 `node_modules/.cache/comfy-affected-graph/`）：`mjs` 每次调用都要把 5312 个节点全读一遍 + 过
  TypeScript 预处理扫描器（本机 2.8s），而图在两次提交之间几乎不变。指纹按「路径 + 文本」算
  sha256（不是 mtime / commit —— 切回旧 commit 与「mtime 没变但内容变了」都不许假命中），
  版本号不符或文件读坏一律回落现建。实测同一命令 `gates:which --changed src/lib/endpoints.ts`
  从 4.1s 降到 0.66s；干净检出没有 `node_modules` 时不缓存（不给依赖读数造假目录）。
  判决链一个字未改：缓存只换「图怎么来」，命中与现建的图逐项相同（用例逐项比对）。
- 判据与退出码语义不动：`GATES` / `ifModify` / 固定清单 / 已知基线红剔除 / `mode` 那一套
  照旧由 `affected-tests.mjs` 与既有登记决定，本次只加「怎么呈现」与「图怎么存」。

## Added

- `gates-which.mjs` 的两枚输出形态旗标 `--full-list` / `--json`（用法段与 `--help` 同步写清；
  拼错的旗标照旧退 2 并点名）。

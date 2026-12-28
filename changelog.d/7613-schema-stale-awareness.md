## Fixed

- 库结构陈旧（`schema stale`）对 MCP / CLI 可感知：MCP `initialize` 的 instructions 附带当前库结构状态与 `GET /api/schema` 读数；写元信息 / 剧本 / 角色 / 分镜前先过结构就绪守卫，未就绪回可行动 `isError`（提示到状态栏点「立即同步」），不再放任裸 SQL 失败（#7613）。
- `agent:film` / `agent:codefilm` 发起前只读 `/api/schema`，`stale` / `missing` / `syncing` 时不发 `run.start` / `codeFilm.startRender`（`--new` 也不先建项目），直接以退出码 `13` 退出并说明同步出口。
- 混合变更批次里先单独应用不丢数据的「缺失表 `CREATE TABLE`」子集（排除 `__new_*` 重建临时表与既有表），如 `scene` / `shot` 先建好；剩余删列 / 重建表仍停在 `stale` 等人工确认。

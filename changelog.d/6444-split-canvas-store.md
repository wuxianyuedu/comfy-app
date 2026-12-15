## Changed

- **拆文件第二十二刀：`project-canvas/canvas-store.ts` 812 → 四份**。
  - `canvas-store-internal.ts`（134 行）：**索引读写原语** —— 两个 storage 键、索引缓存与
    逐行序列化备忘、变更广播、三条「是数组」守卫，以及 `listProjects` / `getProject` /
    `readMap` / `sortByUpdated` 这几个只读索引的出口。
  - `canvas-store-server.ts`（322 行）：**与服务端的同步** —— 服务端行形状、拉取与对账落库、
    推送与删除、按 id 打开某一行的前置（`hydrateProjectFromServer`）。
  - `canvas-store-names.ts`（81 行）：**默认名与取名** —— 「未命名」哨兵与
    `findNextAvailableName` 一族。
  - `canvas-store.ts`（336 行）：入口 —— 原样转出前几份，再留新建 / 回收 / 活跃 id 与
    「所有项目」那一屏（并集 + 出处标注）、删除与改名。

  依赖方向单一：入口 → 服务端同步 → 索引原语；取名只依赖索引原语。`CanvasProject` 类型
  随索引原语走（入口转出），没有一处反向边。

## Fixed

- **两条挂账归零**：`max-lines` 1 份；`typescript/no-unnecessary-condition` 10 处
  （`while (true)` 改 `for (;;)`；`nodes ?? []` / `edges ?? []` / `nodes?.length ?? 0`
  这七处是**旧版本写在盘上的行可能缺这一格**（`isCanvasProjectList` 只判「是数组」），
  按既有口径留守卫 + 行内理由）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。

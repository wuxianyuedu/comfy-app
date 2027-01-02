# 09. 模型库（FR-MD）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.9 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

---

#### FR-MD-01 模型扫描与列表

- 状态：已上线
- 需求：扫描 ComfyUI 模型目录，列出模型（按目录分组）。
- 行为与验收：扫描可重扫（`model.sync`）；条目唯一键是
  `fileName + folder`；扫描根来自设置里的 ComfyUI 路径。
- 落点：`src/server/api/routers/model.ts`、`src/lib/models.ts`

#### FR-MD-02 按目录浏览

- 状态：已上线
- 需求：模型库页面按 ComfyUI 的模型目录浏览 —— 左侧一列目录，选中后右侧显示该目录的模型。
- 行为与验收：所有 ComfyUI 模型目录默认启用（与 ComfyUI 默认状态一致），不再有
  每目录启用 / 停用的配置，也不再提供「模型目录配置」入口；扫描以
  `GET /api/models` 返回的目录清单为准；目录名即模型类型；搜索只在当前目录内生效。
  收录判据（#3368）：非模型用途的目录（custom_nodes，节点代码有专门的管理面板）
  整目录排除；目录内文件按模型扩展名过滤（ComfyUI 对目录列的是全部文件，插件
  仓库的源码 / 文档不算模型）；过滤后没剩文件的目录不出现在目录列。
  空库时按设置里是否填了 ComfyUI 路径分别提示「ComfyUI 还没有配置」或「模型库里还没有模型」，
  两种空态各带一个可点出口：未配置给「去设置」，已配置给「重新扫描」（先跑一轮全目录
  sync 再回读，`retry` 只回读数据库不算扫描）；搜索无结果给「清空搜索」（#5928）。
- 落点：`src/server/api/routers/model.ts`（`configList`）、`src/lib/models.ts`、
  `src/components/studio/models/ModelLibrary.tsx`、`src/components/studio/hooks/use-model-library.ts`

#### FR-MD-03 模型收藏

- 状态：已上线
- 需求：模型可收藏，便于快速找回。
- 行为与验收：收藏落 `favorite` 表（用户级）；收藏不改变启用态。
- 落点：`src/server/db/schema.ts`（`favorite`）

#### FR-MD-04 模型详情、路径动作与引用

- 状态：已上线（#5817）
- 需求：模型行可选中并打开右侧详情：完整路径、体积、类型、可用性与最近扫描时间；
  行内 / 右键菜单可复制文件名、复制完整路径、打开所在目录、在文件管理器里定位；
  显示被哪些在线工作流引用，删除前列出引用并禁用入口；可按名称 / 大小 / 可用性排序，
  排序不改变当前目录与搜索条件。
- 行为与验收：路径与体积由服务端按 ComfyUI 的模型根（含桌面实例的共享目录）定位后随
  列表下发，文件不在盘上时显示「未找到」而不是让列表失败；最近扫描取同步写入的
  `model.scannedAt`；引用按工作流 `rawJson` 里的文件名匹配；删除先查引用，有引用一律
  拒绝（前后端同一条判据），无引用时删除磁盘文件再删库行，文件已不存在时只删库行。
  「打开目录 / 定位文件」的白名单是解析出的模型根（不走设置页的检出目录白名单），
  越界路径默认拒绝。排序（名称升序 / 体积降序 / 可用在前）只作用于筛选后的列表。
- 落点：`src/components/studio/models/ModelLibrary.tsx`、`src/components/studio/hooks/use-model-library.ts`、
  `src/lib/comfyui/model-files.server.ts`、`src/server/api/routers/model.ts`

> 2026-10-26 #2424：`/models` 路由的**浏览版**实现（`src/components/model/**`）
> 已退役，路由页改挂工作区管理版 —— 模型库只有 `src/components/studio/` 一份
> 实现，FR-MD 各条的 UI 落点以它为准。

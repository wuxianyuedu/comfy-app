## Added

- **侧栏八个沉淀型库收进独立可折叠分类「素材库」（#6415）**：`NavItem.group` 加一档 `library`，资产库 / 参考素材库 / 角色库 / 风格库 / 脸库 / 服饰库 / 装饰库 / 特效库 从 `create` 组改归 `library` 组（入口顺序与名称一字未改，只加分组事实）。组头的名字与图标只有注册表一处（`SIDEBAR_LIBRARY_GROUP`），组头插在组内第一项之前（下标由 `sidebarLibraryStartIndex()` 从注册表算，新增一个库只改注册表那一行就自动归组）；组头那一行前面不再补第二条 `Separator` —— 组头自己就是分隔。组头是**折叠开关而不是入口**：没有对应视图 id，不进命令面板 / 配置面 / 页签，图标档点它 URL 不变。
- **折叠态记本机**：新增 `sidebar-library-group-store.ts`（zustand 单例 + `~/lib/browser-storage`，键 `comfyapp.sidebar.libraryGroupOpen.v1`，**默认展开**）。创建期不读 storage、挂载后才 `hydrate()` —— 侧栏全局常驻，创建期读会在「设置里改过折叠」的用户身上撞 SSR 首帧与客户端首帧不一致（与 `launch-timings-entry-store` 同一族坑，ISSUE #5011 口径）。收起时组内行挂 `hidden`（`display:none` 同时退出 Tab 序，实测侧栏可聚焦按钮 23 → 15 正好少 8），入口不删；组外的首页 / 历史 / 队列不受影响。

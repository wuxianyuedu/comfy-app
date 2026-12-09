## Added

- **侧栏八个沉淀型库收进独立可折叠分类「素材库」（#6415）**：`NavItem.group` 加一档 `library`，资产库 / 参考素材库 / 角色库 / 风格库 / 脸库 / 服饰库 / 装饰库 / 特效库 从 `create` 组改归 `library` 组（入口顺序与名称一字未改，只加分组事实）。组头的名字与图标只有注册表一处（`SIDEBAR_LIBRARY_GROUP`），组头插在组内第一项之前（下标由 `sidebarLibraryStartIndex()` 从注册表算，新增一个库只改注册表那一行就自动归组）；组头那一行前面不再补第二条 `Separator` —— 组头自己就是分隔。组头是**折叠开关而不是入口**：没有对应视图 id，不进命令面板 / 配置面 / 页签，图标档点它 URL 不变。
- **折叠态记本机**：新增 `sidebar-library-group-store.ts`（zustand 单例 + `~/lib/browser-storage`，键 `comfyapp.sidebar.libraryGroupOpen.v1`，**默认展开**）。创建期不读 storage、挂载后才 `hydrate()` —— 侧栏全局常驻，创建期读会在「设置里改过折叠」的用户身上撞 SSR 首帧与客户端首帧不一致（与 `launch-timings-entry-store` 同一族坑，ISSUE #5011 口径）。收起时组内行挂 `hidden`（`display:none` 同时退出 Tab 序，实测侧栏可聚焦按钮 23 → 15 正好少 8），入口不删；组外的首页 / 历史 / 队列不受影响。

## Changed

- **store selector 名单从两份 oxlint 配置里拆成唯一出处 `scripts/lib/store-selector-hooks.mjs`（#6415 的连带）**：登记新 store 时要把名单加进 `oxlint.parity.config.mjs` 与 `oxlint.config.ts`，加完那一行把判决配置顶到 901 行，撞上基础设施层 900 行硬闸（§12.6 R5 / §12.13）—— 该闸唯一的出口是拆，没有基线可登记。拆法按职责：名单与两条规则项搬到 `scripts/lib/`（两份配置都 import 它，纯数据、零 Node 内建，§18.4 第三类），`tests/store-selector-shape.test.ts` 的 ② 由「两份逐字一致」升级为「两份都 import 唯一出处，且名单不许再落回配置里」（抄两份这件事本身没了），③ 的真 oxlint 探针改读那份出处、反模式/合法两类断言原样保留（「有配置 ≠ 配置在跑」仍被实测守住）。新文件按台账口径登记进 `scripts/gates/.gate-executor-ledger.json` 的 `notGates`（模块件，自己没有判决）。

# 13. 设置（FR-ST）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.13 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

---

#### FR-ST-01 十四个设置分区

- 状态：已上线（#5945 收敛触控目标、备份行主次与图标档）
- 需求：设置十四分区：外观 / 界面页签 / 应用更新 / 本地模型（Ollama）/ 远程模型 /
  创作后端 / 数据库 / 备份与恢复 / 数据存放位置 / 尺寸配置表 / 项目回收站（见 FR-ST-10）/
  退出与后台服务 / 日志 / object_info 缓存（见 FR-ST-09）。
- 行为与验收：分区表唯一出处（`SETTINGS_SECTIONS`）；外壳三态
  （首帧 loading / 失败降级 / 就绪）；同一份实现挂两个点
  （工作区设置页签 + `/settings` 路由），只差视口高度。外观分区按
  「主题 / 品牌图 / 字号与圆角 / 字体」四个子分区组织，字体输入排在
  平台查看过滤之前，字体文件失败文案带出底层原因（#5959）。界面页签配置
  未取回时显示同形骨架与读取提示，失败给原因与重试；启动耗时入口单独成卡
  （#5960）。应用更新有可用版本时以「下载并更新」为唯一主操作，重启只在
  安装完成待重启时出现；本地更新检测按钮保留 28px 触控目标（#5961）。
  本地模型分区按「连接 / 服务 / 模型 / 温度」四个子分区组织，每组有标题、
  作用范围与分隔边界（#5962）。远程模型分区的读取失败有原因与重试，加载态
  保留双栏骨架，供应商 / 模型空态都带就地新建入口（#5963）。项目状态读取失败
  时主区显示错误与重试，左侧阶段栏与制作阶段都显示占位，不再冒充「进行中」
  （#6038）。删除项目后首页「最近项目」立即移除该卡片并重读本地索引（#6039）。
  创作后端分区按
  「安装路径 / 运行偏好 / 自动行为 / 只读诊断与出口」四组组织（#5964）。
  数据库分区的 Drizzle Studio 运行时以「打开查看」为唯一主操作，状态查询失败
  给原因与重试，日志行头按钮保持 24px 触控目标（#5965）。备份分区的恢复确认
  跟在被点行下方并自动聚焦，清单读取失败给原因与重新读取，加载态铺同形骨架，
  「含应用数据」只按真实配对标注（#5966）。数据存放位置总表的迁移正文与落点
  同用 12px，存放位置徽标可键盘聚焦查看细目（#5967）。尺寸配置表会标出已改
  格子与已改数量，恢复默认前弹二次确认（#5968）。退出与后台服务分区说明
  「新设置只对下次拉起的实例生效」，纯说明行用「说明」徽标与开关行区分
  （#5969）。日志设置按「显示的日志来源 / 日志行距 / 显示元信息列」三组给标题
  （#5970）。「远程模型」分区是
  左侧供应商列表 + 右侧供应商详情（Base URL / 接口格式 / API Key / 模型列表），
  供应商与模型的增删改都在这一屏完成（#3501）。全页低频动作（打开日志面板、
  重新读取、用备份恢复、恢复推荐温度、模型行动作）命中区 ≥24px；备份列表行的
  待恢复动作不升实心、保持 outline + disabled；行内图标统一 16px、Spinner 用
  基元默认档（#5945）。
- 落点：`src/app/(main)/settings/hooks/use-settings-page-types.ts`、
  `src/components/settings/SettingsView.tsx`、`SettingsShell.tsx`

#### FR-ST-02 备份与恢复

- 状态：已上线
- 需求：数据库可备份 / 恢复；保留最近 3 份；恢复下次启动生效。
- 行为与验收：备份走 `VACUUM INTO` + `integrity_check` 验证，落
  `<应用根>/data/backups/`；一份完整快照含数据库、本机应用数据、共享 CAS / 产物
  对象与快照清单，清单记录数据库大小 / 表数 / sha256、应用数据逐文件 sha256 与
  对象引用；恢复前逐项校验清单与实物，不一致拒绝登记 / 恢复。缺清单只在真正的
  旧备份（无快照元数据目录、无 CAS 对象）上保留带警告的兼容通道；轮转后自动清理
  未被剩余快照引用的 CAS 对象并报告释放量，清单损坏时拒绝清理并报出原因。
  恢复**只写标记**，真正换文件在下次启动（`applyPendingRestoreAtBoot`）；
  **刻意不提供**就地换文件（运行期多进程持有该库）；换文件前必先留退路。
- 落点：`scripts/db/db-backup-core.mjs`、
  `src/server/api/routers/setting.ts`（`backup*`）、
  `docs/guide-database-backup.md`

#### FR-ST-03 退出与后台服务

- 状态：已上线
- 需求：退出应用时杀掉后台拉起的服务（ComfyUI / Ollama）；有任务正在运行或排队时，
  退出前先二次确认。
- 行为与验收：退出即杀（不等自然超时）；杀整棵树（平台判据收两处，
  见 AGENTS 硬规则 3）。**退出前确认只在有在跑任务时出现**：主窗关闭（未开
  `closeKeepTray`）与托盘「退出」在在跑任务数 > 0 时先弹确认框（「继续运行」默认
  聚焦 /「仍然退出」），点「仍然退出」才退出；没在跑任务保持原语义（关窗即退 /
  托盘退出直接退，零打扰）。在跑任务数 = 队列快照的 `running`（记 1）+ `queued` +
  `comfy.pending`。确认框 2 秒内未收到前端回声则壳自动放行退出（页面挂了不许把
  关窗变成关不掉）。口径见 `launch-and-build.md` §1.9。
- 落点：`src/server/api/routers/setting.ts`（exit 区）、
  `src/lib/process/kill-process-tree.ts`；退出前确认：`src-tauri/src/lib.rs`
  （`ExitGuardState` / `intercept_exit_for_running_tasks`）、`src/lib/shell/exit-guard*.ts`、
  `src/components/exit-confirm/ExitConfirmGuard.tsx`（`layout.tsx` 根布局挂载）

#### FR-ST-04 数据库工具

- 状态：已上线
- 需求：可从这里起停 Drizzle Studio、在浏览器打开。
- 行为与验收：起停有状态回显（不假装「已起」）；端口不撞 dev 端口族。
- 落点：`src/server/api/routers/setting.ts`（`dbStudio*` procedures）

#### FR-ST-05 数据存放位置提示

- 状态：已上线
- 需求：每类数据都配一枚图标标明**存在哪儿**，并在该类数据被配置的地方显示
  这枚图标；知道存在哪儿之后，迁移这一部分数据才知道怎么操作。
- 行为与验收：① **落点登记是唯一出处**（`src/lib/data-location/data-locations.ts`：
  数据种类 × 存放位置 → 类别 / 图标 / 落点 / 迁移办法），界面上的徽标与总表都
  从这儿取，不存在第二份落点字面量；② **图标按「存放位置类别」配**（数据库 /
  本机应用数据 / 项目代码库 / 本机磁盘 / 浏览器存储），同一落点上的数据用同一枚
  图标 —— 用户问的是「存在哪儿」，不是「是哪类数据」；③ 徽标落在该类数据被配置的
  地方（模型适配、模式契约编辑器、设置各分区、工作流库列表），悬浮说明里给出
  具体落点与迁移办法；④ 设置页「数据存放位置」分区按数据种类铺一张总表
  （每类数据一行，说清存在哪儿、迁移时怎么搬）；⑤ 本应用**不把数据托管到远端
  服务**，所以登记表里没有「远端服务」这一类（不预置空转的位置）；
  ⑥ **只在某一运行形态下成立的落点，按形态收**（ISSUE #5450）：落在项目代码库里的
  那几项（`repo-file` + `src/**`）登记了 `formats: ["dev-checkout"]` —— 免安装版 /
  安装版（standalone 分发）的载荷里没有 `src/`（只有编译进产物的快照），那个形态下
  徽标不画、总表不出行、也不留空节。形态由服务端给（`setting.runtimeFormat`，
  与「官方预制可不可写」同一条 `isDevCheckout`），前端不自己探测。
- 落点：`src/lib/data-location/data-locations.ts`、
  `src/components/data-location/`（徽标与总表）、
  `src/app/(main)/settings/components/DataLocationSection.tsx`、
  `src/server/api/routers/setting.ts`（`runtimeFormat`）

#### FR-ST-06 尺寸配置表（比例 × 分辨率）

- 状态：已上线（ISSUE #3948 补差集落盘；ISSUE #5001 起项目默认运行期只读）
- 需求：设置页「尺寸配置表」分区列出图片 / 视频两场景的「比例 × 分辨率」宽高表，
  改一格即用；本机覆盖**改一格即存**（落应用数据）；项目默认那份入库 JSON 跟代码
  走，运行期只读（ISSUE #5001）。
- 行为与验收：① 项目默认那份是**入库 JSON**
  （`src/lib/media/size-preset-defaults.json`），读侧现读磁盘、读不出来才回落
  编译进包的快照（写完即生效，不必重启进程）；② 本机覆盖落
  `data/size-presets.json`，读取侧逐格合并（缺行 / 缺档 / 坏值一律回退基准）；
  ③ 项目默认那份入库 JSON 运行期只读不写（ISSUE #5001：入库的 defaults 文件不是
  运行期写回目标），改它走改代码 / 提 PR 那条路；
  ④ 还原默认的基准是**当前项目默认**那份，不是编译进包的旧快照；
  ⑤ 本机覆盖**差集落盘**（ISSUE #3973）：覆盖文件只留与项目默认不同的格子
  （写侧对现读项目默认取差集）—— 项目默认后续改动能穿透到存过覆盖的机器，
  「改回默认」= 该格从覆盖里消失；读取侧逐格合并不变（缺行 / 缺档 / 坏值
  一律回退基准）；
  ⑥ 出图链路的宽高换算读**同一份生效表**（ISSUE #3972）：工作流库封装
  （客户端传水合表 / 服务端现读）、工坊 api・comfyui 通道、定妆照远端通道、
  成片合成画幅与 ffmpeg scale、MCP 生图的老口径尺寸反解 —— 设置里改的表
  改的是出图行为，不只是界面显示；「尺寸 · 分辨率档」端口的**档位反解**
  也按同一份生效表比对（ISSUE #4099），不与正向换算用两份表。
- 落点：`src/lib/media/size-presets.ts`（纯函数层 + 项目默认解析）、
  `src/lib/media/size-preset-defaults.json`（项目默认）、
  `src/lib/media/size-preset-fs.server.ts`（读侧：生效表，双宿主安全）、
  `src/lib/media/size-preset.server.ts`（写侧落盘）、
  `src/app/api/size-presets/route.ts`、
  `src/app/(main)/settings/components/SizePresetSection.tsx`

#### FR-ST-07 本地 Ollama 连接测试与模型发现（#5820）

- 状态：已上线
- 需求：设置 → 本地模型的 Base URL 提供「测试连接」：无论 Ollama 是否由本应用
  启动，都按当前草稿地址探测 `/api/tags`，成功即列出可用模型；失败给出可读原因。
- 行为与验收：① 点「测试连接」按当前 Base URL 探测，不要求先「启动 Ollama」；
  ② 成功后有模型走下拉选择，少于一个/无模型时保留手填并标「未经校验」；
  ③ 失败落到「未运行」并提示确认服务、端口与返回格式；④ 服务启动后
  原有探测仍会自动刷新下拉。
- 落点：`src/app/(main)/settings/hooks/use-settings-page-ollama.ts`、
  `src/app/(main)/settings/components/LlmLocalSection.tsx`

#### FR-ST-08 设置页表面层级（#5909）

- 状态：已上线
- 需求：设置页按「页底 → 卡片 → 行」三层分配边界：卡片一道实线外框 + 底色，
  行只靠灰底与卡片拉开一档，不再叠第三圈描边；卡片内分组改用分隔线，
  不再套「卡内卡」描边盒。
- 行为与验收：① 共享基元 `SettingsCard` 只留外框与底色、不投影（平铺页面上
  投影不增加层级）；② `SETTINGS_ROW_CLASS` = 灰底 + 圆角 + 内距，不含描边 ——
  可编辑控件自身仍有边框，行与纯文本的区分靠底色；③ 「本地模型」的温度分组用
  `border-t` 分隔而非内框；④ 状态提示仍保留 success / warning / danger 的语义表面，
  不为了「扁平」牺牲可辨识性；⑤ 不改主题预设与全局圆角 / 颜色 token。
- 落点：`src/components/ui/settings-card.tsx`、
  `src/app/(main)/settings/components/LlmLocalSection.tsx`

#### FR-ST-09 object_info 缓存查看（#6427）

- 状态：已上线
- 需求：设置页「诊断」组提供只读的 object_info 缓存查看：把编译期基线、本机
  快照、运行时内存三层缓存的统计与来源展示出来，供排查 COMBO 候选缺失 / 短标签
  派值 / 校验拦下入队。
- 行为与验收：① 概览展示三层各自的类数、基线播种的 ComfyUI 版本与生成时间、
  本机快照最近刷新时间、内存全量/按类缓存命中与负缓存状态；② 类清单按类名与
  python 模块搜索，每行标出生效来源（编译基线 / 本机快照，判据与合并时 `at`
  大者胜一致）、候选字段数与最近确认时间；③ 点开某类才按类读取完整 def 并用
  JSON 查看器展开，首屏不下发全量 object_info（实测 ~4.7 MB）；④ 缓存读取失败
  给用户可见的错误与重试，不静默；⑤ 基线入库 JSON 只保留消费方读取的 def 字段
  （input / input_order / python_module / name），并带播种版本 meta；同步脚本合并
  本机快照时对同名类候选的实质变化给出冲突提示，不静默覆盖。
- 落点：`src/lib/comfyui/object-info-disk-cache.ts`（只读 accessor）、
  `src/lib/comfyui/raw.ts`（内存缓存状态）、
  `src/server/api/routers/setting.ts`（只读 procedure）、
  `src/app/(main)/settings/components/ObjectInfoCacheSection.tsx`、
  `tools/scripts/object-info-baseline-sync.mjs`

#### FR-ST-10 项目回收站

- 状态：已上线
- 需求：应用受管的废弃文件不再默认逐条进系统回收站，而是收进项目内的
  `.comfyui-trash/`：按批次聚合（一批一个目录 + 一份清单）、可恢复、可看占用、
  可按批次清理。**严格分两类**：用户主动删的资产（素材）进回收站，可恢复；
  派生文件（任务产物 / 预览缓存 / 临时渲染 / 任务日志）不进，走各自的上限清理。
- 行为与验收：① 素材删除（`/api/materials` 的 `DELETE`）改为 `moveToTrash`：
  一次删除 = 一批（`<时刻>-<原因>-<随机后缀>`），整批一份 `manifest.json`
  （原路径 / 删除时刻 / 大小 / 文件数 / 原因 / 过期时刻），同卷 `rename`、
  跨卷回退复制后删源；搬不成时逐条记 warn 并回落原地直删（删除必须做成）。
  ② 恢复回原路径；目标被占时**不覆盖**，并列 `(恢复 N)` 并回 `conflict: true`。
  ③ 配额三件同时生效（保留天数 / 容量上限 / 文件数上限，默认 7 天 / 2 GB / 2 万
  文件）：启动时与本进程启动后每小时跑一次自动清理，过期优先、其后最旧优先，
  并回可读日志；手动「按配额清理」同一条判据（`selectEvictions`）。
  ④ 设置页「数据 → 项目回收站」显示占用、最近一次清理读数、批次与条目清单，
  提供恢复 / 彻底删除整批 / 清空（两次确认弹窗）；配额三格改完即时落库。
  ⑤ 废弃目录进 `.gitignore`、`next.config.js` 追踪排除与门禁扫描面排除，
  分发产物层逐条点名删除（不随包出去）。
- 落点：`src/lib/trash/trash-spec.ts`（批次命名 / 清单解析 / 配额淘汰 / 冲突命名）、
  `src/lib/trash/trash-store.server.ts`（搬入 / 恢复 / 彻底删）、
  `src/lib/trash/trash-clean.server.ts`（自动清理与读数）、
  `src/server/api/routers/trash.ts`、`src/app/api/materials/route.ts`、
  `src/app/(main)/settings/components/TrashSection.tsx`、
  `src/instrumentation.ts`（`trash-clean` 启动分支）。

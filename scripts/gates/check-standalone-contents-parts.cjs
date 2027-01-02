/**
 * check-standalone-contents.cjs 的纯数据清单（与主文件同源，拆出以守住 max-lines 闸口）。
 *
 * - ALLOWED_SCRIPTS：scripts/ 白名单（运行时真的会读的条目）
 * - REQUIRED_RUNTIME_FILES / REQUIRED_HOST_FILES / REQUIRED_PAYLOAD_FILES：产物必备件
 *
 * 新增条目改这里；判定逻辑仍在 check-standalone-contents.cjs。
 */
const ALLOWED_SCRIPTS = new Set([
  "devtools/install-comfyapp-helper.ps1",
  "dev-launcher.mjs",
  "dev-launcher-facade.mjs",
  "dev-launcher.ps1",
  "dev-launcher-session.mjs",
  "app-port.mjs",
  // 随包分发的 AI 指挥 CLI：桌包里没有 pnpm / 检出，用户与外部 AI 直接
  // `node <载荷>/scripts/platform/agent-film.mjs --help` 用它指挥运行中的应用；它 import 的
  // app-port.mjs 已在上面；与 RUNTIME_SCRIPTS 同源，缺一份即红。
  "platform/agent-film.mjs",
  "platform/agent-film-lib.mjs",
  "platform/schema-preflight-lib.mjs", // CLI 静态 import 的展示层与发起前 /api/schema 预检。
  // 「应用服务为什么结束」的落盘侧，与 RUNTIME_SCRIPTS 同源。
  "app-service-exit.mjs",
  "devtools/env-preflight.mjs",
  "db/db-schema-state.mjs",
  // 拆件带出的 schema 提示文案分片：db-schema-state.mjs 顶层静态 import 它。
  "db/db-schema-state-parts.mjs",
  "db/db-push-core.mjs",
  // 备份 / 恢复唯一实现（D6，dev-launcher 静态 import）。与 RUNTIME_SCRIPTS 同源。
  "db/db-backup-core.mjs",
  "db/db-backup-core-parts.mjs", // 拆件带出的恢复提示文案分片（db-backup-core 静态 import）
  "db/app-data-backup.mjs", // 本机应用数据 / CAS 增量备份与恢复（db-backup-core.mjs 静态 import）
  "db/app-data-entries.mjs", // 应用数据的逐文件清单与实物比对（app-data-backup.mjs / backup-manifest.mjs 静态 import）
  "db/backup-cas.mjs",
  "db/backup-database.mjs",
  "db/backup-artifacts.mjs",
  "db/backup-cleanup.mjs",
  "db/backup-lock.mjs",
  "db/backup-manifest.mjs",
  "db/backup-snapshot.mjs",
  "db/db-restore-swap.mjs", // 恢复换主库那一步（db-backup-core.mjs 静态 import）
  "db/restore-pipeline.mjs",
  "db/backup-listing.mjs",
  "db/restore-marker.mjs",
  "db/app-data-merge-settings.mjs",
  "reap-process.mjs",
  // ComfyUI 执行器独立宿主（P3 §5 第 2 期 · Phase 2-C）：由 dev-launcher.mjs
  // 的 spawnExecutorHost 在 COMFY_EXECUTOR=host 灰度下起；桌面包里也要能起来。
  // 与 standalone-private-inputs.mjs 的 RUNTIME_SCRIPTS 同源，缺一份即红。
  "executor-host.mjs",
  "launcher-core/executor-host-supervisor.mjs", // 宿主监督者（与 RUNTIME_SCRIPTS 同源）
  "launcher-core/executor-heartbeat.mjs", // 宿主心跳文件原子写入（与 RUNTIME_SCRIPTS 同源）
  // 宿主的预编译运行时图 + 构建清单（3-E1，ISSUE）：构建期产出、不在仓库
  // 源码里，与 RUNTIME_SCRIPTS 同源登记（漂移的两头都难查：剔除侧漏 = 产物缺件，
  // 检查侧漏 = 把合法产物判成违规）。
  "executor-host.runtime.mjs",
  "executor-host.build.json",
  // 协作活动流来源：dev-launcher.mjs 顶层静态 import，缺它编排器
  // 加载期 ERR_MODULE_NOT_FOUND。与 RUNTIME_SCRIPTS 同源，缺一份即红。
  "platform/dev-handle.mjs",
  "lockfile/render-lock-diff.mjs",
  "lockfile/lock-diff.mjs",
  "launcher-core/procs.mjs",
  "launcher-core/shell.mjs",
  "launcher-core/shell-outcomes.mjs",
  // COMFY_EXECUTOR 判据的纯 Node 侧唯一定义（launcher 门控与 executor-host 都
  // 静态 import 它；ADR §14 D5）。缺它时 host 静默跑成骨架。
  "launcher-core/executor-mode.mjs",
  // 「按开关拉起执行器宿主」的同一份实现：编排 6.5 步与生产启动
  // 链路都经它，缺这份 = 编排器加载期 ERR_MODULE_NOT_FOUND。
  "launcher-core/executor-host-spawn.mjs",
  "launcher-core/command-echo.mjs",
  "launcher-core/log.mjs",
  "launcher-core/run.mjs",
  // 拆件带出的运行日志目录遍历分片：launcher-core/run.mjs 顶层静态 import 它。
  "launcher-core/run-parts.mjs",
  "launcher-core/worktree.mjs",
  "launcher-core/orchestrator.mjs",
  "launcher-core/corepack.mjs",
  "launcher-core/splash-assets.mjs",
  // 「收尾定性」这一族（规范 §4.5.3）：四种成因的判决表与文案、
  // 以及运行期退出的写点判据。与 RUNTIME_SCRIPTS 同源，缺一份即红。
  "launcher-core/downstream-exit.mjs",
  // 基础设施层拆分带出来的五份内部分件（第四刀）：dev-launcher.mjs
  // 顶层静态 import 它们，缺一份就是加载期 ERR_MODULE_NOT_FOUND ——「双击没反应」而本地
  // 开发一切照旧。与 RUNTIME_SCRIPTS 同源，缺一份即红；shell-inputs.mjs 是壳时效的指纹件。
  "launcher-core/downstream.mjs",
  "launcher-core/preflight.mjs",
  "launcher-core/storage-preflight.mjs",
  "launcher-core/shell-inputs.mjs",
  "launcher-core/storage-root.mjs",
  "launcher-core/shell-ops.mjs",
  "launcher-core/misc-ops.mjs",
  "launcher-core/port-reap.mjs",
  "launcher-core/port-collision.mjs",
  // 主流程按阶段拆出来的四份：预检桥段、桌面壳阶段、
  // 起服务桥段、就绪等待。`dev-launcher.mjs` 顶层静态 import 它们 —— 缺任一份
  // 就是 `ERR_MODULE_NOT_FOUND`（ESM 加载期解析整张图），表现与上面那批一样。
  "launcher-core/startup-gates.mjs",
  "launcher-core/shell-stage.mjs",
  "launcher-core/dev-boot.mjs",
  "launcher-core/ready-wait.mjs",
  // 启动耗时时间线：dev-launcher.mjs 顶层静态 import，缺这份
  // 同样是加载期 ERR_MODULE_NOT_FOUND。与 RUNTIME_SCRIPTS 同源，缺一份即红。
  "launcher-core/timeline.mjs",
  // 服务端耗时细分：dev-launcher.mjs 顶层静态 import，缺这份同样是
  // 加载期 ERR_MODULE_NOT_FOUND。与 RUNTIME_SCRIPTS 同源，缺一份即红。
  "launcher-core/server-timings.mjs",
  // 运行期「陈旧路由表」自愈与它的归因纯函数（`dev-launcher.mjs` 顶层静态 import）+
  // 归因又静态 import 的依赖面唯一出处：三份与 `RUNTIME_SCRIPTS` 同源，缺一份即红。
  "launcher-core/runtime-heal.mjs",
  "launcher-core/sync-attribution.mjs",
  "lib/dependency-face.mjs",
  // 「本检出 `.git` 在哪」的唯一实现：`launcher-core/run.mjs`
  // 顶层静态 import 它 —— 缺这份就是编排器加载期 ERR_MODULE_NOT_FOUND（表同上）。
  // 与 `RUNTIME_SCRIPTS` 同源，缺一份即红。
  "lib/git-dir.mjs",
  // dev-handle.mjs 依赖 `lib/git.mjs` 的 mainCheckoutRoot：与 RUNTIME_SCRIPTS 同源。
  "lib/git.mjs",
  "lib/proc/stats.cjs",
  "lib/gate.mjs", // gate.mjs: db-schema-state.mjs 迁移后静态 import 它
  "lib/cli.mjs", // 启动编排与桌包入口迁移 scriptArgs 后静态 import 它
  "lib/proc.mjs", // 同步跑子进程的公共运行时（dev/start/runtime-heal/standalone-runtime）
  // 桌包 standalone 运行入口与 env 装配（）：缺这份 = 载荷退回直接起 server，
  // 首启建表与运行期 env 装配（硬规则 17 不含 .env）一起失效。
  "standalone-runtime.mjs",
  "launcher-core/standalone-runtime-env.mjs",
  "launcher-core/next-listen-host.mjs",
  // standalone 运行期数据根（日志 / 导出）：把「载荷根 / 安装目录」换成 OS app-data
  // 目录。standalone-runtime.mjs 经 buildStandaloneRuntimeEnv 把算出的
  // 根透传给 Next server，两侧必须指同一处。与 RUNTIME_SCRIPTS 同源，缺一份即红。
  "launcher-core/app-data-dir.mjs",
  // 代码成片的 Blender 固定载荷（P4-C）：与 RUNTIME_SCRIPTS 逐字同源（集合相等由
  // tests/dist-artifact-hygiene.test.ts 核对）。
  "renderer/blender/driver.py",
  "renderer/blender/engine/__init__.py",
  "renderer/blender/engine/anim.py",
  "renderer/blender/engine/cel.py",
  "renderer/blender/engine/character.py",
  "renderer/blender/engine/clouds.py",
  "renderer/blender/engine/core.py",
  "renderer/blender/engine/freestyle.py",
  "renderer/blender/engine/instancing.py",
  "renderer/blender/engine/post.py",
  "renderer/blender/engine/sky.py",
  "renderer/blender/engine/vrm_character.py",
  "renderer/blender/assets/vrm/README.md",
  "renderer/blender/assets/vrm/seed_san.vrm",
  "renderer/blender/assets/vrm/vrm1_constraint_twist.vrm",
  "renderer/blender/addons/VRM_Addon_for_Blender-4_10_5.zip",
]);

const REQUIRED_RUNTIME_FILES = [
  "app-route-turbo.runtime.prod.js", // 所有 route.ts
  "app-page-turbo.runtime.prod.js", // RSC 页面
  "pages-turbo.runtime.prod.js", // middleware
];

const REQUIRED_HOST_FILES = [
  "scripts/executor-host.mjs", // 进程外壳（env 解析 / 心跳 / 领取节拍）
  "scripts/launcher-core/executor-host-supervisor.mjs", // 宿主监督者（退出即重启）
  "scripts/executor-host.runtime.mjs", // 预编译运行时图（缺它 = 退回 tsx 分支 → boot FAILED）
  "scripts/executor-host.build.json", // 构建清单：inputs/externals，供门禁复算
];

const REQUIRED_PAYLOAD_FILES = [
  // 代码成片的渲染载荷（P4-C）：`render-blender.ts` 启动前正是查这两件。
  "scripts/renderer/blender/driver.py",
  "scripts/renderer/blender/engine/__init__.py",
  "scripts/renderer/blender/engine/freestyle.py",
  "scripts/renderer/blender/engine/vrm_character.py",
  "scripts/renderer/blender/assets/vrm/seed_san.vrm",
  "scripts/renderer/blender/assets/vrm/vrm1_constraint_twist.vrm",
  "scripts/renderer/blender/addons/VRM_Addon_for_Blender-4_10_5.zip",
  // standalone 运行入口与它的环境装配：分发产物按硬规则 17 不含 .env，
  // 运行期配置只能由这份入口装配。
  "scripts/standalone-runtime.mjs",
  "scripts/launcher-core/standalone-runtime-env.mjs",
  // 首启建表的 DDL：载荷里没有 drizzle-kit，建表只能靠这份随包的 SQL。
  "schema.sql",
  "THIRD-PARTY-NOTICES.txt", // 第三方许可证声明：装配步现生成，宽松许可要求随包保留
];

module.exports = {
  ALLOWED_SCRIPTS,
  REQUIRED_RUNTIME_FILES,
  REQUIRED_HOST_FILES,
  REQUIRED_PAYLOAD_FILES,
};

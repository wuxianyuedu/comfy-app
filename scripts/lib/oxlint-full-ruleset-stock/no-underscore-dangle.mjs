/**
 * 「全规则档」存量挂账 · `no-underscore-dangle`（ISSUE #6455）。
 *
 * 读数：2026-12-10 根目录 `--type-aware` 探针实测 **156 处 / 58 份**，不是估读。
 * 2026-12-15：拆 `comfyui/workflow-subgraph-parse-graph.ts` 时清掉 1 处（官方 wire 键
 * `_meta` 改用常量键写入 + 本地 `titleByNode` 读回，两处都不再出现带下划线的标识符）。
 * 2026-12-16：拆 `comfyui/executor-cli.ts` 四份时清掉 3 处（`_loggerRef` → `loggerRef`；
 * 进程级子进程表 `__comfyCliProcs_v1` → `comfyCliProcsV1`，同 orchestrator 那一刀同形）。
 * 2026-12-16：拆 `server/workshop/orchestrator.ts` 时清掉 2 处（进程级那一格原来是
 * `__workshopCreateDedup_v1`，去掉前导下划线改成 `workshopCreateDedupV1` —— 它是 globalThis
 * 上的私有槽，没有对外契约）。
 * 2026-12-15：拆 `comfyui/raw.ts` 时清掉 6 处（三个 `/object_info` 缓存槽原本带前导下划线，
 * 拆进 `raw-object-info.ts` 后是模块私有，直接改成无下划线名；注释里的引用同步改）。
 * 2026-12-15：拆 `comfyui/client.ts` 时清掉 5 处（`_resolvedBase` 与两个 `globalThis` 槽
 * `__comfySilentProbeV1` / `__comfyStartingLogV1` 一并去掉前导下划线，`status.ts` 里的注释引用同步改）。
 * 下面每行 = 一份文件 + 该文件存量处数；名单是逐字路径而不是 glob，所以新增文件
 * **不自动继承**豁免 —— 新代码必须遵守规则，只在现存的这几份里留账。清一份就从这里删一行，
 * 那份文件的规则随之回到判决面。口径与批次切法：`docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.5。
 *
 *
 * @type {Record<string, number>}
 */
export const stock = {
  "e2e/appearance-steps.spec.ts": 3,
  "scripts/affected-tests/affected-tests.mjs": 8,
  "scripts/build-desktop.mjs": 1,
  "scripts/gates/check-scripts-typecheck.cjs": 2,
  "scripts/gates/gates-which.mjs": 6,
  "scripts/gates/run-ast-gates.cjs": 2,
  "src/app/api/dev/server-id/route.test.ts": 1,
  "src/components/message-center/message-center-store-persistence.test.ts": 1,
  "src/components/message-center/message-center-store.ts": 2,
  "src/components/studio/WorkflowNodeJsonPopover.tsx": 10,
  "src/components/ui/slider.tsx": 1,
  "src/lib/comfy/comfy-busy-store.ts": 2,
  "src/lib/comfy/comfy-liveness-client.ts": 2,
  "src/lib/comfy/comfy-state-client.ts": 2,
  "src/lib/comfyui/execution-graph.ts": 1,
  "src/lib/comfyui/executor-dispatch.test.ts": 4,
  "src/lib/comfyui/executor-dispatch.ts": 2,
  "src/lib/comfyui/executor-finalize-deps.ts": 1,
  "src/lib/comfyui/lifecycle-keepalive-watch.ts": 3,
  "src/lib/comfyui/lifecycle-state.ts": 4,
  "src/lib/comfyui/liveness-signal.ts": 2,
  "src/lib/comfyui/localWorkflows.ts": 2,
  "src/lib/comfyui/object-info-disk-cache.ts": 6,
  "src/lib/comfyui/queue-signal.server.ts": 2,
  "src/lib/comfyui/reaper-core.ts": 2,
  "src/lib/comfyui/state-watch.ts": 2,
  "src/lib/comfyui/status.ts": 3,
  "src/lib/comfyui/sweep-negative-cache.ts": 2,
  "src/lib/comfyui/workflow-detail-combo.ts": 1,
  "src/lib/comfyui/workflow-detail-raw-proxy.ts": 9,
  "src/lib/comfyui/workflow-detail-raw.ts": 1,
  "src/lib/comfyui/workflow-detail-json.ts": 1,
  "src/lib/comfyui/workflow-subgraph-parse.test.ts": 2,
  "src/lib/drizzle-studio/lifecycle.test.ts": 1,
  "src/lib/drizzle-studio/lifecycle.ts": 2,
  "src/lib/log/event-loop-watch.server.ts": 2,
  "src/lib/server-cache.ts": 2,
  "src/lib/shell/boot-branches.server.ts": 1,
  "src/lib/sqlite-tx-guard.ts": 2,
  "src/lib/unique-id.ts": 1,
  "src/server/api/trpc.ts": 3,
  "src/server/codefilm/three-page-script.ts": 5,
  "src/server/db.ts": 2,
  "src/server/film/compose-ffmpeg.ts": 2,
  "src/server/lib/audit.test.ts": 4,
  "src/server/workshop/db.ts": 4,
  "tests/affected-tests.test.ts": 4,
  "tests/fixed-gate-input-faces.test.ts": 3,
  "tests/helpers/jsdom-capability.ts": 1,
  "tests/log-common-invoke.test.ts": 3,
  "tests/trpc-surface-executors.test.ts": 1,
  "tests/workflow-row-shape.test.ts": 1,
};

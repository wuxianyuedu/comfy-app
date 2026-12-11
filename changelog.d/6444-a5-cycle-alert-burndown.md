## Changed

- **「全规则档」A 批第五块：`import/no-cycle` 8 处 + `no-alert` 4 处清零（12 处）**，挂账 21 → 19 条。
  两族都是**真改**，没有台账禁用。
- **断环三处，拆法统一为「共享的那一小块下沉成叶子模块，入口原样转出」**（调用方导入路径不变）：
  - `executable-resolve.ts` 不再 `export … from "./pnpm-resolve"`（`export … from` 本身就是一条
    import，正是环的那半边）→ 四条宿主（`launcher-core/shell.mjs`、`ci-cp936-exit.mjs`、
    `ci-dependency-update-pr.mjs`、`recompute-lint.mjs`）与 `console-run` / `cnb-cli` 改直接
    import `pnpm-resolve.ts`。副产物：`executable-resolve` 的依赖闭包回到「只有 `platform.ts`」，
    正是它文件头那条跨宿主叶子性要的形状。
  - `SAFE_ARGV_BUDGET` 下沉为 `scripts/affected-tests/affected-argv-budget.mjs`（spawn 与编排层
    都要它，留在编排层会成环）。
  - 档登记与「谁在写」的判据下沉为 `scripts/freshness/freshness-track.mjs`（`FRESHNESS_TRACKS` /
    `freshnessTrack` / `contextSubject` / `gitUser`），ledger 与 ledger-sync 各自朝它 import。
- **`no-alert` 4 处换成真弹窗**：队列批量取消走 `ui/confirm-dialog`（选中条数在弹窗里点名，
  hook 里的 `window.confirm` 删掉、确认上移到视图层）；「移到第几位」新增
  `QueueMoveToPositionDialog`（`ui/dialog` + `ui/input`，输入校验与原文 prompt 同一口径）；
  工具台（无框架单页）用 `<dialog>` + 一个 `confirmAction()` 小件替掉两处阻塞 `confirm()` ——
  原生 `confirm()` 在内嵌浏览器里未处置时整页卡住，这四处都是那个形态。
- 两条规则同批登记进「已清零规则集」闸（`ZERO_RULES` 55 → 57 条）。
- `QueueMoveToPositionDialog` 是 PascalCase `.tsx`（R1 要求），而 `unicorn/filename-case` 要
  kebab —— 两者对 `.tsx` 互斥，按 #6489 的既有裁决记进 filename-case 的挂账名单（一行，1 处）。
- 顺带：`src/server/feedback/cnb-cli.test.ts` 的替身从 `executable-resolve` 改挂
  `pnpm-resolve`（`resolveCommandInvocation` 已经搬到那里）；`SAFE_ARGV_BUDGET` 搬家后
  `scripts/gates/.gate-thresholds.json` 里那条账的 `file` 跟着改（数值 24000 不变）。

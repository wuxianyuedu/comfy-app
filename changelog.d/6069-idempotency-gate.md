## Added

- **新增 `scripts/gates/check-idempotency.cjs`：把「幂等 / 并发」里能机器判的四格收成判据**（ISSUE #6069 / #3819 的机器执行者）。
  #3819 前后两轮审计全是人工逐处读源码得来的，结论只活在 Issue 评论里；本次把其中**形态确定、成本可控、
  能指到行**的四格固化成判据，进 `.githooks/pre-commit` 的 AST 聚合档（`run-ast-gates.cjs`，与其余 6 条
  共享一次解析），按需入口 `pnpm check:idempotency`。四档各自的判法与正解见脚本文件头：
  - **A 档（硬闸）**：`node:fs` 的内容写入（`writeFile` / `copyFile` / `appendFile` 一族）必须有并发闸 ——
    进程内 `AsyncMutex` / `KeyedAsyncMutex`，或跨进程 `flag: "wx"` / `rename` 原子发布。
    `mkdir(recursive)` 与 `rm(force)` 刻意不算闸（并发下自幂等，不是「守住了一份内容」）。
  - **B 档（棘轮）**：`existsSync` 的结论隔着 `await` 再用作写入前提（#6062 的形状）。
  - **C 档（棘轮）**：`setTimeout` 自递归既没有具名预算常数、也没有 `clearTimeout` 可停入口。
  - **D 档（棘轮）**：`<Button>` / 确认弹窗上挂的动作处理器没有 `pending` 门（#6060 的形状）。
  - **E 档（棘轮）**：追加型日志（append-only）—— 语义可接受，只挡新增，不进 A 档硬闸。
  B/C/D/E 走棘轮基线（`scripts/gates/.idempotency-baseline.json`，落地时 11 处），只挡新增、允许下降。

- **A 档落地时修掉的两处真实缺陷**（都是同一形：两个写方 + 一个读方，读方可能读到半个文件）：
  `src/lib/comfyui/lifecycle-session-log.ts` 的会话标记与 `src/lib/shell/launch-diagnostics.ts` 的
  `run/launch-status.json`，都改成「同名临时文件 + `rename` 原子发布」。后者的读方是启动页的 250ms tick，
  原先可能正好落在半个 JSON 上，把「还在启动」闪成「状态文件损坏」。

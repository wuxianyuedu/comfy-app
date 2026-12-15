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

## Fixed

- **判据里硬拼 `<root>/.git`，被 `git-dir-literal-scan` 判红**（本 PR 的 CI 失败格）：
  `check-gate-thresholds.cjs` 与 `check-ts-nocheck-ledger.cjs` 的 `absentInTree()` 用
  `fs.existsSync(path.join(ROOT, ".git"))` 判「在不在检出里」。链接工作树里 `.git` 是
  **文件**不是目录，硬拼恒假 ⇒ 这两条判据在那种检出上会静默失效。改走
  `scripts/lib/git-dir.mjs`（「本检出的 `.git` 在哪」只有一份实现）。

- **`absentInTree()` 把「真的删了」读成「还没进来」**：`git ls-files --error-unmatch`
  的默认列是**索引 ∪ 工作树**的并集 —— 一个 `git add` 过又被删掉的文件它照样 exit 0，
  于是「陈旧豁免」这一向对**真的删了源码却没删台账**的那一笔永远不报。现在先问
  `git ls-files --cached --error-unmatch`（索引里有没有它），再问 `fs.existsSync`
  （磁盘上有没有它），两者都指向「这里确实没有它的内容」才判陈旧。

- **`check-gate-thresholds.cjs` 的账目类型收口**（`tsc --noEmit` 那格的 3 条
  `TS7006 Parameter 'e' implicitly has an 'any' type`）：返回形状声明在 `readLedger()`
  的 `@returns` 上，调用处不再重复一遍。

- **夹具跟上「带版控的树」这个前提**：`tests/ts-nocheck-ledger.test.ts` 的 setup 里
  `git init` + 空提交，「陈旧豁免」那条先 `write` + `git add` 真的放进去、再 `remove`
  删掉（不然它测的是「从没存在过」）；原「扫描面一份文件都没有」那条改成守另一支 ——
  判据自己在扫描面上时不许念「一份文件都没扫到」。

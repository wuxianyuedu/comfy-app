## Changed

- **「全规则档」A 批第六块：`unicorn/no-process-exit` 26 处清零**，挂账 19 → 18 条。
  规则本身要的就是「别用 `process.exit()` 截断尚未 flush 的 stdout」，所以按形态分两档改：
  - **21 处改成 `process.exitCode = …` / `return`**：顶层 `main()` 守卫（8 份脚本）、函数内早退
    （`ci-toolchain-selfcheck` / `check-app-port-vectors` / `ci-console-encoding` /
    `ci-image-plan` / `workshop-mcp-stdio`）、`shell-smoke` 与 `migrate-artifact-taxonomy`
    把顶层流程包进 `main()`（早退用 `return`）、`object-info-baseline-sync` 的 `--dry` 改 `else` 分支、
    `check-file-structure` 的判红改「`gateFail` + `exitCode = 1`」、`else` 里才走 `gatePass`。
  - **4 处留带理由的台账禁用**：`launcher-core/misc-ops.mjs` 的信号收尾（launcher 握着子进程 /
    服务器句柄，`exitCode` 可能永远排不空 —— 用户按 Ctrl-C 之后进程不退）、`tools/toolbox/server.ts`
    的关闭回调与 3s 兜底（常驻服务，等的正是「排不空」那一天）、`ship/ship-title.mjs` 的标题不合规
    （`pickTitle` 的返回值**就是标题**，没有「失败」可交回上层判红；`throw` 会把给人读的提示换成栈，
    `exitCode` 会让 ship 拿不合规标题继续建 PR）。
- 两条**源码形状**用例跟着改（拦的语义没变）：`tests/ci-toolchain-selfcheck.test.ts` 的守卫形态
  认 `process.exitCode = main()`（也保留对历史 `process.exit(main())` 的接受）、
  `tests/app-port-vectors-timeout-classification.test.ts` 的「真不一致那一支照旧拦」认 `return 1`。
- 规则登记进「已清零规则集」闸（`ZERO_RULES` 57 → 58 条）。

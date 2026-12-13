## Added

- **GA 判决族第三批：收工话术层**（ISSUE #6645）：承 #6634 / #6639 / #6642 三批之后，这一族里
  最接近「零直连判据」的一块补齐 —— `ci-ga-verdict-verdict.mjs` 的 `finishLine` 与
  `finishReadings` 在 `tests/**` 里 **0 引用**、`finishHints` 只有 1 条排序用例、
  `finalLookLines` 只有 2 个断言、`finishAndExit` 只有一句 **源码文本** 断言。
  新增 `tests/ci-ga-verdict-verdict-finish.test.ts`（32 条）：终局那一行四种判决分支 +
  status 缺席（带 / 不带「平台上另有一笔」）、`state` 空写 `(空)`；收尾三段按 `--json` /
  判绿 / 判红 / 没判过各念哪几段（用 spy 断「出口被没被调用」与参数透传）；`finishHints`
  的**四条互斥优先规则**逐条（期望值直接取那一条出口自己的输出，不抄第二份话术）；
  终态后那一读的三档（不交 / 负值 / `0.0s` / `10.0s`，`(未读)` 与 `(未标)`）；收工口的
  退码与「`--json` 只吐一行机器读数」。只加判据，不改实现。

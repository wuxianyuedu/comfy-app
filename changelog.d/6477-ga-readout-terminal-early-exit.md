## Fixed

- **`GA 回调结论回读` 不再对一笔已是终态的回调把 70m 预算走满**（ISSUE #6477）：
  现场（PR #6466 · `cnb-tvv-1k9fpk6im` · `stage-0`，1h10m 后 exit 2）那一笔回调**从
  第一眼起就是 `state=error`**，而日志每 10s 念一遍
  `state=error（未终态，已等 33m / 预算 70m），继续等` —— 读的人只会觉得「它明明红了
  为什么还在等」。

  成因在「认不出归属」那一支的收工条件：`#6452` 为治「2.1s 抢答」把它改成
  `notVerifiable && denied !== true` 才收工，于是 `absent`（`cnb` 不在 PATH）与 `denied`
  （403）两种**结构性**缺席都被留在循环里。而本笔一旦已是终态，等下去的唯一指望就是
  「归属读数下一眼答出来」—— 那件事在结构性缺席下不会发生。现场那一跑正是两枚标记
  同时在（环 1 / 环 3 `ENOENT`、环 2 403），`deniedEarly` 为假、预算被走满。

  同批三处，判据一个字没松（退码仍是 `2`，fail-closed 拦合）：

  ① **收工条件**：新增 `unverifiedUnreachable`（`notVerifiable && (absent || denied)`）
     与读数自带的 `unrecognizedTerminal`（终态 + 本跑 sha 三个来源全空）—— 两者都只在
     **本笔已报终态**时成立，`pending` 那档照旧等满预算（不拿「读不出来」替 GA 抢答）。
  ② **话术**：新增 `unrecognizedTerminalLines()`，把「已经是终态、而本跑 sha 一个都没
     读到」的成因与下一动作（派发侧送 `GA_CALLBACK_SHA` / 把 `cnb` 装上）念出来；
     `ownersDeniedLines()` 末行「照旧把预算走满」改成与行为一致的表述。
  ③ **不叠两段同义话术**：`terminalUnknown` 与 `notVerifiable` 同时成立时只念前者 ——
     否则「该装工具」与「该补读权」并列，读者只能二选一。

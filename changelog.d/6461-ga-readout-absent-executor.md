## Fixed

- **`GA 回调结论回读` 把「执行者不在场」与「平台没答」分开念**（ISSUE #6461）：
  `质量门禁` 那一格跑在平台池 Linux 容器里，而 `cnb` 的装法只写在
  `.cnb/ci-image/Dockerfile` —— 现场读数（PR #6460 · `cnb-qi7-1k9fhn8aj` · `stage-0`，
  success 1m10s）说明那一格上 `makeRunner()` 每次都是 `ENOENT`：开跑前取证恒念
  「构建列表取不到（`cnb` 不可用 / 平台没答）」、归属链三环恒念「归户证据缺席」。
  同一份代码在**本机**（`cnb` 在 PATH 上）读同一笔回调 build 是正常的
  （`pr=6460 / sha=02cf5da8`）—— 所以问题不在判据、也不在代码，在**那一格没有执行者**。

  三处同批（判据一个字没松：拿不到证据仍是 `2`，fail-closed 拦合）：

  ① **取证侧分开**：`readDispatchEvidence()` 在取不到列表时探测一次 spawn 层错误
  （新增 `executorAbsent()`，只认 `ENOENT` / `status: -1`），是执行者缺席就念
  「这一格没有 `cnb` CLI（执行者不在场，不是平台没答）」并印出下一动作
  （`.cnb/ci-image/Dockerfile` 里 `npm install -g @cnbcool/cnb-cli` 那一句）；
  其余缺失才念「平台没答 / 应答读不成列表」。
  ② **归属链分开**：`readCallbackOwners()` 新增 `ABSENT_MARK` 读数（与 `DENIED_MARK`
  同一输出面）—— 三环全 `ENOENT` 是「把工具装上」的事，三环全 403 是「换条证据 /
  补读权」的事，两种缺席此前共用一句话。
  ③ **话术分开**：新增 `absentLines()`，这一档不再把人指向读权与 `GA_CALLBACK_SHA`
  （那两条在这个成因下都不成立），并明说**照旧把预算走满**再退 `2` —— 执行者缺席不是
  「本跑的回调不会来」。

  `.cnb.yml` 那一格的注释补了一句：这一格**依赖构建历史读数**，缺执行者要按「装工具」
  处理，别读成「平台没答」。

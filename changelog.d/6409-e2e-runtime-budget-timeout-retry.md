## Fixed

- **runtime-budget 首页首屏预算档：同跑判红、隔离复跑判绿**（ISSUE #6409）。两条根因分别处置：

  **① 单轮的异常分两种、处置相反。** 红在采样阶段（`e2e/support/runtime-budget.ts` 的
  `collectSamples`），不是断言阈值 —— 同跑时 4 份 spec 在同一个 webServer 上抢冷编译与 CPU，某一轮
  `page.goto` 撞上 `navigationTimeout`，旧实现把这一轮直接抛出去，整条采集就红了。现在超时是**负载形态**
  （这一轮没测成）⇒ **原地重测这一轮**（至多 2 次、不占轮次、不丢样本）；其他异常是取数口径坏了 ⇒ 照旧抛。
  上限用完还在超时则抛，话术说的是「这时段这台机器连一次导航都完成不了」而不是「首屏超预算」。
  `navigationTimeout` / `timeout` / 基线倍数**一个字节没动**（§11.13 那条「不许拿预算换绿」）。

  **② 基线档与判据档对齐：`loadEventEnd` 只在生产构建档判。** 基线是在 `start`（首屏零编译）档量的，
  而 `dev` 档的 `loadEventEnd` 吃进 Turbopack 按需编译 —— 同跑实测 696.6 / 822.9 / 1010.2ms 三跑全在
  2× 之外，隔离跑同一份却绿（同批 FCP 反而更低，148~244ms）。拿只在一种负载形态下成立的基线去判另一种，
  判出来的是档位差。`dev` 档仍判 **FCP**（主线程侧真劣化照样红），并把降档与读数用
  `test.info().annotations` **念出来**，不静默跳过。每日档跑的就是 `start` 档，判据在真正的执行形态上完整。

- 负载形态档（`dev` 现场编译 / `start` 生产构建）进失败话术：`e2e/support/preflight-ports.mjs` 新增
  `readServerMode()`（与 `playwright.config.ts` 的 `resolveWebServerCommand()` 同形）原样放进**已经在走**的
  `E2E_PREFLIGHT` 那一行 JSON，`spec.ts` 读它写进断言消息 —— 不新开 env、不另立一处判定。

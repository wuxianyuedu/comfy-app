## Fixed

- **GA 回读 `merge-env-absent` 从「比不了」补上处置（#6548 之 a）**：`api_trigger*` 这一档平台
  不注入 `CNB_PULL_REQUEST_*`，于是回调判定的六态里 `target_check=merge-env-absent` 只念状态名、
  不给下一步（#6532 现场：读者看到「比不了」以为派发或回调出了问题）。实情是这一档的
  **绑定 sha（`GA_CALLBACK_SHA`，即派发请求体的 `sha`）本身就是权威归属键** —— 回读格
  「按本跑 sha 定向枚举」用的正是同一枚。现在两个执行者（`ci-ga-verdict-judge.mjs` 与
  `.cnb.yml` 内联那段，逐行同形）在该档明确念出处置：
  `target disposition: merge-env-absent -> bound sha is authoritative, readout enumerates callbacks
  by GA_CALLBACK_SHA (no action here)`。退码与判据一个字不改（该档本就不拦，处置只是把「为什么
  不用管」说清）。
  本单另两条根因不在代码侧：b) 过清理期只回骨架的 build 无出口、c) relay 派发后无只读回读口
  （GA 侧接没接、为什么没写，CNB 看不见）—— 属平台面，留在该单继续跟。

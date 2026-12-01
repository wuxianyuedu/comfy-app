## Fixed

- **push 被远端 ref 抢先时，ship 不再把它念成「判据红」**（ISSUE #5490）。同一份本地检出被
  多个并发会话共享时，`pnpm ship --merge`（以及任何走 push 的那一跳）会撞
  `! [rejected] feat/x -> feat/x (fetch first)`；旧形状与「pre-push 的合并前复算真的红了」
  落在同一个 `1` 里，屏幕上那句「pre-push 的合并前复算没放行」读起来像「我的代码有问题」，
  而事实常常是另一个会话刚往同一条 ref 推过一笔（#5487 那一轮撞了三次）。现在：
  `scripts/ship/ship-push-failure.mjs` 的 `classifyPushFailure` 多认一支 `non_fast_forward`（`fetch first` / `non-fast-forward` /
  `stale info` / `Remote rejected` / `Updates were rejected because` 等指纹，优先级排在
  `remote` 之后、`hook` 之前），话术明说「这是 ref 冲突，不是判据红：push 根本没走完」，
  并从 push 原话里念出「远端比本地多 N 笔」，出口给 `git fetch <远端> && git merge
  <远端>/<分支>`（或 `rebase`）—— 脚本一次也不自动 pull / rebase，并哪几笔进来是人判。
  退码多一档 `8 PUSH_REJECTED`（与 `3 CONFLICT` 同族：改动本身没问题，是树外面先动了），
  主链 `runPushStage` 与 `--rerun-ci` 两个调用点共用 `pushFailureCode` 这一份判定。
  同处补一条读数 `probeRemoteRef` / `remoteRefMovedLine`：push 被拒后现读远端同一 ref
  （`git ls-remote`）与本地跟踪引用比一比，不一致就念「这条 ref 的远端顶端已经是另一笔」——
  本地跟踪引用天然是上次 fetch 时的事实，它落后于远端正是 ref 冲突的成因。

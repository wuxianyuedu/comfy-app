## Fixed

- 修 CI 红时先做一次并行会话只读自查：`--diagnose` 判红与 `pnpm ship` 阶段 0 都比较远端 ref 顶端与本地跟踪引用，不一致就提示先 `git fetch` 看远端那笔，若已是同一处修复就不要重写。
- `push` 退 8（`PUSH_REJECTED`）的话术补上「远端已是同一处修复 ⇒ 不要重写 / 不要并轨」这一支，并保留原来的 `fetch + merge / rebase` 并轨出口。

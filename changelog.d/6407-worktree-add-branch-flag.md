## Fixed

- **`pnpm worktree:add --branch` 不再被 git 判成 `unknown option`（#6407）**：`--branch` 是本工具的旗标，`git worktree add` 只认短旗标 `-b`；此前原样透传导致命令直接退 129（只能退回 `--detach origin/master` 再手工 `git switch -c`）。翻译收进纯函数 `worktreeAddArgs()`（唯一出处），`--detach <ref>` 路径不变；`--branch` / `--detach` 少给值时提前退 2，不再把空串喂给 git。用例两层：argv 形态断言（含「不许出现 `--branch`」的反向断言）+ 真进程真 git 端到端（建出的 worktree 确实挂着该分支）。

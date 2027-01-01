## Changed

- **`pnpm gates:which` 的空改动面提示补上计划面入口**（8064）：干净检出 / 尚未动手时
  不再只报「改动面为空、退 2」，而是给出可复制的 `pnpm gates:which --changed <计划路径…>`
  引导，并说明已有改动仍为空时先确认基线；用法与 `--help` 同步。
- **文档把 `gates:which` 从「开工前必跑」挪到「改动面确定后」**：`AGENTS.md` 开工前三步
  只读 README / docs/README / AGENTS；`docs/README.md` 的日常开发与按改动面查章节说明
  同批改成「改动面确定后跑，尚无改动时用 `--changed <计划路径…>` 按计划面查」。

## Added

- `tests/gates-which.test.ts`：`emptyFaceMessage` 的计划面引导与「没有结论 / 退 2」口径用例。

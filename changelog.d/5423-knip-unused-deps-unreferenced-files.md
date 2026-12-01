## Added

- 新增 knip（`knip`，固定 `6.49.0`）未使用依赖 / `src` 未引用文件 / 幽灵依赖（`unlisted`）**只读盘点**入口 `pnpm deps:unused`（`knip --include files,dependencies,unlisted --no-exit-code`；配置 `knip.json`）。首阶段不判红、不进 pre-commit / `check:all`、**不自动删除**；按需档 `pnpm check:all --mode depsUnused` + `.on-demand-duties` + `quality-gate` `run:false`；与 `check-dead-exports`（地基层值导出零消费硬闸，规范 §12.16）互补；`shadcn` 式同域消费 / barrel 不误报。清单收窄到可信后再把「未使用依赖」一维做棘轮。ISSUE #5423。

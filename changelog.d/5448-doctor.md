## Added

- **开发期环境健康有了汇总读数：`pnpm doctor`**（ISSUE #5448）。此前「我这个检出全不全、
  能不能直接开工」只能照 `docs/standards/15-附录.md` §15.5 的速读路径逐条手敲，而那十件事
  的失败形态彼此不同、**都不报「我缺了」**：装坏的原生件（硬规则 9）、`.env` 的三态、
  库与迁移账本、`core.hooksPath`、python-venv、`.mcp.json` 四个 server 各自的前提。
- 每项给**三态读数**：`ok` / `缺（附可执行下一步）` / `没量到（附原因）`；退码
  `0` / `1` / `2` 与 `pnpm agent:index` 逐条对齐，汇总取最坏值 —— **`没量到` 绝不落成 `ok`**。
- **一个检查项都不新写**：十项全部转调既有入口（`check:toolchain` / `env-preflight` /
  `agent:index` / `check:deps-freshness` / `db-schema-state` + `db-inspect` 那一族），
  doctor 只做「跑一遍 + 汇总 + 给下一步」。它是**读数不是判据**：不进 pre-commit，
  也不等于「环境好了」。
- `--fix` 只做三件幂等且已确定的事（接回 git hooks / `env:init` / `setup:comfy-cli-venv`），
  **一次也不跑 `pnpm install`** —— 硬规则 9：应用服务在跑时安装会让原生模块被活进程锁死。
- **`.env` 预检有了 pnpm 名字**：`pnpm env:preflight [--json]`。能力此前只在
  `scripts/dev.mjs` / `scripts/start.mjs` 内部被 import，想起来去问一句的时刻恰好不在那里。
- Windows 双击入口 `tools/start/doctor.ps1`（`-Fix` 转成 `--fix`），登记进
  `docs/standards/launch-and-build.md` §9.5 的跨平台动作对照表与 README / `tools/README.md`
  的入口清单；用法与边界见 `docs/guides/doctor.md`。

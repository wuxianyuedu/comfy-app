## Fixed

- **comfy-cli venv 的 pip 安装配上项目级 PyPI 镜像**（ISSUE #6217）：两台机器 `doctor:env --fix`
  在「安装 comfy-cli」一步卡死 / 超时（branch6：`[22:38] 安装 comfy-cli 超时（1800s）`；
  重跑时 pip 进程无任何活动 TCP 连接、日志一行不吐）——根因是直连 `pypi.org` 不可达，
  修机器是一时的，下一个同事克隆仓库还会撞同一堵墙。镜像**进仓**：
  - **取值链**：`PIP_INDEX_URL`（进程环境变量）> `.env` 同名键 > 仓内默认
    （清华 TUNA `https://pypi.tuna.tsinghua.edu.cn/simple`）——开箱即用，不靠每人先配机器；
    回官方源：`.env` 或环境变量显式给 `https://pypi.org/simple`。解析走
    `env-preflight.mjs` 的 `parseEnvFile`（同一条最小子集，不引第二份）。
  - **覆盖面**：五个 pip 网络调用（升 pip / 装 comfy-cli / 装 comfy-mcp / 升级 comfy-cli /
    `pip index versions` 版本查询）全部带 `-i <源>`；本地操作（`pip show` / `-c import`）不收。
    用了哪个源、出处是什么写进日志（失败时能看出是不是源的问题）；comfy-mcp 的
    可复制手工命令也带源。
  - **`.env.example`** 补 `PIP_INDEX_URL=""`（显式空值 = 没填 ⇒ 走仓内默认；
    未注释键才进 `env:init` 的补齐面 ⇒ 已有检出跑一次就能拿到这一行）。
    它是开发机侧的变量，不进 `src/env.js` schema、不随包分发（同 COMFYAPP_DEV_HANDLE 口径）。
  - **拆分**：`setup-comfy-cli-venv.mjs` 加镜像后越过 oxlint 400 行硬闸 ⇒ 按 §12.6
    把「升级状态读数与节流」簇（`compareVersions` / `readUpgradeState` /
    `saveUpgradeState` / `upgradeCheckDue`）切到 `scripts/devtools/comfy-cli-upgrade-state.mjs`
    （判据不变，只换住处；`prefer-number-coercion` 的清零批形态随迁）。
  - **门禁连带**（触面文件的既有 lint 债，两处机械修）：`compareVersions` 的
    `String(x ?? "")` 改 `(x ?? "")`（`String` 对 string 是恒等转换）、
    `main()` 的布尔取或按规则要求加 disable 行（`??` 会把 false 当「有值」短路掉第二个检查，语义不能换）。
  - 用例：`tests/setup-comfy-cli-venv.test.ts` 新增 8 条（取值链四态 / 注引号剥离 /
    空串等价 / `-i` 形状 / 调用点覆盖源码扫描 ≥7 处 / `.env.example` 文档行）。

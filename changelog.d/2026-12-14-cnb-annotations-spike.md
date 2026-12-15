## Added

- **spike 探针（只出读数、恒退 0，随探针分支撤，不合入主干）**：
  - `scripts/ci/probe-cnb-annotations.mjs` —— 实测 CNB commit 元数据能否当回读链的归属载体。
    端点与方法取自公共插件 `cnbcool/annotations` 的源码（不是文档转述）：
    `/{repo}/-/git/commit-annotations/{sha}`，GET / PUT（体 `{annotations:[{key,value}]}`）/
    DELETE 按 key，鉴权头是 `Authorization: token <CNB_TOKEN>`（**前缀 `token`，不是 `Bearer`** ——
    与本仓 `ci-token-scopes.mjs` 用的那枚不同，这本身是一条要记的事实）。
    脚本对预合并 sha 依次 GET → PUT → GET → DELETE，把每一步状态码与响应片段打进日志；
    **任何结果都退 0**（这是读数不是判据，不许把流水线弄红），且从不输出令牌值（只报长度非空）。
  - `.cnb.yml` 的 PR 主列加一格「元数据探针（只读数，不判定）」，同批登记
    `COMFYAPP_CI_GATES` 与 `GATE_TIER_LEDGER`（tier=PR）—— 门格总账要求双向相等。

## 说明

本轮只回答两条：PR 事件注入的令牌**读不读得到**元数据、**预合并那枚合成 commit 收不收**元数据
（顺带量「PR 令牌能不能写」）。第三条（回调侧令牌能否写）**本探针不测** —— 要测它得往
`api_trigger_ga_verdict` 那条流水线加格子，而那条正是回读链本体，本次约定「只测不改」。
探针分支的 PR 不合并，读完日志即关闭并撤掉这些改动。

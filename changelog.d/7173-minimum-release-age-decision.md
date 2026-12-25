## Changed

- `pnpm-workspace.yaml` 的 `minimumReleaseAge: 0` 补上**决策记录**（`docs/standards/launch-and-build.md` §6.2，硬规则 2 的签字面），生产台账 C2 随之从「缺决策记录」改为已取舍并出表。结论是保持 `0`：本仓是冻结锁文件安装形态，年龄门槛会连**锁定版本**一起拒装，于是升级候选 PR 的 CI 当天必红 —— 换来的是不可控红灯而不是多一层安全。补位面逐层写清：锁文件冻结、升级只经人工评审 PR（不开 automerge）、已知漏洞扫描（`pnpm dependencyAudit` 的「包 + advisory」棘轮 + 每日 Dependabot / code-scanning 巡检开单）、评审期可见性（`deps:diff` / `license:check` / `sbom:generate`）。残余风险点明：刚发布的投毒若正好被候选 PR 挑中且评审未识别，没有机械拦截。将来要收紧时的最小路径（候选侧只挑 ≥ 门槛时长的版本 + 显式覆盖出口）同节写明，本次不改键值。

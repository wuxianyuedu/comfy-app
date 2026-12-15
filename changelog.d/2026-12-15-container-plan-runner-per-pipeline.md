## Fixed

`.cnb.yml` 的 runner 判据一直在念一份**没人继承的模板**，读数是假的；改成逐条流水线读。

- `ci-container-plan.mjs`：`runnerShape()`（只认文件里第一个 `runner:`）换成逐条的
  `pipelineRunnerShapes()`，并新增 `anchorRunnerShapes()` 展开 `- <<: *ga_dispatch` 那一批触发口。
  旧实现读到的第一份 `runner:` 住在 `.common: &common` 锚点内，而该锚点今天零引用
  （`<<: *common` 在非注释行 0 处），于是 `容器计划：runner self-hosted` 与实际形态
  （15 条流水线全部平台池）逐字相反，那句「自托管上整格会答 `Runner does not enable Docker.`」
  的警告也已无对象。
- `describePlan()` 不再给「全仓一个 runner 形态」留字形：按条计数念，并单独点名漏写 `runner:`
  的流水线（那是静默落平台池的那一形）。
- `tests/ci-container-plan.test.ts`：把 `self-hosted` 这个被钉住的假读数改成真实形态，并补一条
  **反向复算**——只把主列改成自托管 ⇒ 仅那一条翻、其余 14 条不动（证明逐条真在读，不是硬编码）。
- `.cnb.yml` 顶注第一行从「跑在根组织自托管 Windows 节点上」改成现役形态，并把整段自托管叙述
  明确标成历史形态读法（配置正文里早已写着这是对旧决定的显式推翻）。

## Changed

规范 §13.5.3.4.1.5 的实现落点与判据段同步改写，记下这条教训：**判据的输入必须是活引用，
不是"看起来像规格的那一段"**。

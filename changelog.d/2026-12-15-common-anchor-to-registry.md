## Changed

`.cnb.yml` 的 `.common` 流水线模板降级为明确的门禁台账；锁改为逐条显式引用。

- 那个锚点今天**零引用**（`<<: *common` 非注释行 0 处），它里面的 `runner`（自托管 `namespace: group`
  - `tags: [win]`）、`lock`、`retries` 与六个 env 键**从未落到任何流水线上**。继续留在配置里的
    唯一效果是骗读配置的人 —— 而已经有判据被它骗了（容器计划的 runner 读数，见同日另一碎片）。
- 块名改为 `.ci-gate-registry`，只保留**确实被判据从文本读取**的登记项（`COMFYAPP_CI_GATES` /
  `COMFYAPP_CI_DISABLED_GATES` / `COMFYAPP_CI_GATES_ELSEWHERE` / `COMFYAPP_CI_PYTHON_PROBE`），
  并在头注写明「没有任何 `<<:` 引用它，也不该有」。惰性的那几件删除。
- 原先住在那份模板里的两把 PR 锁，改成显式锚点 `.lock-pr` / `.lock-mirror-pr`，主列与镜像出口
  由内联块改为引用它们 ⇒ 15 条流水线的锁现在**只有一种读法：引用**。
- 判据随之逐条化（`tests/no-platform-ci-config.test.ts`）：
  - `hasPipelineLockCancelInProgress()` 与 `pipelineLockKeyTemplate()` 不再解 `.common`，
    改按每条流水线自己引用的锁定义判；
  - runner 那格改为复用 `ci-container-plan.mjs` 那份唯一解析器（不再在本文件里写第二份），
    并新增两条真判据：每条都读得到形态、没有一条 `missing`；
  - R1 的文案不再声称「会继承 `.common` 那条模板」（盘上已无继承关系），改说落平台默认 key
    的真实后果；`lockClassViolations()` 的两道卫兵换了次序（先判「一条都没解析出来」，
    否则解析器坏了会被误报成「配置没写锁」）；
  - 反向夹具整体改成现役形状，并给「替换没命中 ⇒ 判据空转」这一形加了自卫兵。
- 顺带修掉解析器一个潜伏的洞：`pipelineLockAssignments()` 只收缩进 6 的 `name:`，而
  `- name: 质量门禁` 这四条把名字写在列表项那一行 ⇒ 它们在表里一直是空名字（过去恰好都走
  `lockRef === null` 那一支，没人拿名字过判，所以没响）。
- `tests/ci-dev-drive-root.test.ts` 的 `pipelineEnv()` 定位随块名更新，头注说明它读的已是
  台账而非「流水线级 env」。

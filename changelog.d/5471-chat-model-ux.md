## Fixed

- 文本模型未启用时工坊没有可行动出口（ISSUE #5471）：`ModelCascadeSelect` 的空模型提示点名「设置 → 远程模型」启用已配置文本模型；
  新增纯函数 `effectiveModelError`（`channel-options.ts`），剧本生成 / 角色提取 / 分镜提取在发起请求前统一检查生效文本模型，
  没有模型时不再把空 model 发给上游，而是就地展示同一句提示。明暗两态真机截图已回帖。\n\n

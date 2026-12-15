## Fixed

- 镜头生图 I2I 链路（ISSUE #5470）：`ShotStudio` 远端分支现在按模式收集镜头级参考图 / 角色定妆照的可访问 URL，
  以 `images` 整组下发，不再漏传参考图；`api-channel.server.ts` 的适配器字段支持点分路径
  （`extra_body.image`），agnes 等把图生图输入放在 `extra_body` 的上游能正确收到；仓库官方适配器预制
  `model-adapter-defaults.json` 同步写入 agnes-image-2.5-flash 的 T2I / I2I 映射。上游 Agnes I2I
  当前整体返回 500（直连官网 API 同样失败），应用侧已把请求形状对齐官方文档，错误原样上屏。\n\n

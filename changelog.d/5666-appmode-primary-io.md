## Changed

- **App Mode 成为 IO 主配置**（#5666）：工作流 rawJson 里有 `extra.linearData`
  时，读取侧自动把它映射成暴露面（输入按节点判 widget / param，输出取首槽位名），
  同名条目的显示名 / 必填 / seed / 模式默认值等元数据从 `workflowIO` 原样保留；
  没有 `linearData` 时才回落到应用内勾选。详情富化、运行入队与执行收口共用同一份
  解析，不再出现「预览按 App Mode、运行还按旧勾选」。
- 「IO 预览」页签头部显示来源徽标（**App Mode 配置** / **应用内配置**）。App Mode
  模式下引脚集合以它为准，只保留显示名 / 必填 / 默认值 / seed 等参数级编辑，
  不再提供显隐眼睛与拖拽排序。
- 删除详情「App Mode 选引脚」页签与 `exportForAppMode` / `appModeInfo` /
  `applyAppModeSelection` 三条 procedure：不再需要导出 `ComfyAPP-` 副本、深链原生
  前端勾选、再手动「读回」。既已导入的工作流直接按文件里的 App Mode 选择生效。

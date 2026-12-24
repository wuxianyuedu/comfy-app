## Fixed

- **视觉评审不再回落主文本模型，角色资产进入评审闭环（#7051）**：`getVisionLLMConfig` 只在候选里选显式声明图片输入（`inputTypes` 含 `image`）且启用的模型，没有可用多模态模型时返回 `null`，视觉评审抛可行动错误（去哪配 + 模型示例），run 侧按未评审停在人工停点；新增 `characterPortrait` / `characterThreeView` 两套量表，定妆照与三视图渲染后自动评审、不过走有界 `redo_character`（次数耗尽转人工），判定分别写回 `character.portraitReview` / `character.threeViewReview`；角色卡文本评审作为 run 的 `review_characters` 动作复用 `reviewContent(..., "character", ...)`，失败同样有界重写或停人工。

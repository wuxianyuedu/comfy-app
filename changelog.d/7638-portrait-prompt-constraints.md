## Fixed

- **定妆照提示词补齐立绘约束、去掉 mood 词**：新增工坊定妆照统一口径
  `src/lib/workshop/portrait-prompt.ts`（`compileCharacterPortraitPrompt`），追加「角色设定图、单人、
  全身站姿正面、纯色背景、无文字水印」约束；`buildCharacterPrompt` 不再把性格 / 气质拼成
  `mood: …` 写进画面提示词，旧 `positivePrompt` 回落里的 mood 段也会被摘掉，负向词补
  「多人 / 裁切 / 出框 / 复杂背景」。
- **定妆照默认竖版 2:3、不跟成片画幅**：界面定妆照会话、自主 run `render_character_refs`、
  `planCharacterImage`（MCP / 服务端角色生图）统一默认 `2:3 / 1M / 64`，显式传入尺寸仍可覆盖；
  自主 run 不再用 `shotSizeFor()` 的成片画幅出定妆照。
- **评审量表与生成约束对齐**：`characterPortrait-v1` 的「单人主体 / 全身立绘构图」与生成端约束同向；
  新增 `portrait-prompt.test.ts`、`prompt-builder.test.ts`、`shot-media-plan.test.ts`、run 与界面
  用例，钉住「定妆照提示词必含立绘约束、不带 mood 词、默认 2:3」。

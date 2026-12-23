## Fixed

- **工坊分镜提示词统一（#7047）**：新增 `src/lib/workshop/storyboard-prompt.ts` 作为分镜提示词、zod schema 与容错解析的单一出处，run 引擎、界面逐幕 AI 拆镜、界面从剧本提取三通道统一产出并落库 `shotType / cameraMove / description / characterNames / dialogue / durationSec / promptHints{light,exposure,texture} / negativeHints`，补齐角色、台词、时长与运镜字段；`buildShotPrompt` 按「画幅 / 参考 / 主体位置 / 空间 / 动作 / 光线 / 曝光 / 质感 / 声音 / 避免」十段顺序拼装；新增动漫作画术语与镜头语言 skill 种子，`animation` 类型默认带运镜、质感与作画术语指引，剧本生成也加入动画专属要求。

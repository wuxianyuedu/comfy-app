## Added

- 本地化工作流数据层（ISSUE #5512 / #5486 G-LOCAL）：`localizationFlow` / `localizationAdvance` 语言状态机（源 → 翻译 → 校对 → 配音 → 字幕 → 交付，终态不可推进）；`sourceDialogueOf` 复用 `animatic.audioDialogueTracks` 取源语言台词单一事实源。翻译 / 配音 / 字幕合成由后续切片复用既有链路。

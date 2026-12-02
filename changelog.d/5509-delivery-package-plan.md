## Added

- 交付包清单与缺口核验（ISSUE #5509 / #5486 G-DELIVER）：`deliveryPackageFiles` 组装交付包文件清单（成片 / 字幕 / 分轨音频 / 分镜表 / 资产清单 / 提示词-种子-模型清单），`deliveryPackageGaps` 按必填 kind 返回交付包缺口。导出与平台预设由后续切片；交付自检复用既有 `film-audit`。

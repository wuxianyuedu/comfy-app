## Added

- 景别阶梯与 180° 轴线只读检查（ISSUE #5308，借鉴 liblibTv 工艺手册 2.6/2.8）：景别分远/中/近三档，相邻同档给补景别提示（机位类不误报）；镜头可选 screenDirection / axisSide，相邻方向相反或轴线分属两侧给越轴提示；缺字段不发声、不阻断。接入 checkStoryboardQuality 整表级日志，实链补传 shotType/axisSide/screenDirection。补 5 条纯函数用例 + 1 条集成断言，产品阶段④口径同步更新。

## Fixed

- 建片时把镜头出场角色 `characterIds` 写入 `filmShot.params`，与合成前连续性核对共用 `src/lib/film/shot-params.ts` 的键名常量；核对可取得真实数据，并在相邻镜出场角色完全不同时给出提示。
- 自主 run 拆分镜每镜补齐跨镜五锚（同场景相邻镜逐字继承上一镜、场景切换采用模型新值），并写入 `dialogue` 与尾帧接力来源 `continuityFromShotId`（首镜留空）；分镜提示词 / schema 增加 `anchors` 字段，缺锚时由场景 / 光线 / 角色服装补齐。
- 同步产品文档与连续性说明。

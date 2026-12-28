## Fixed

- **「抽卡重出」（gacha）真的换种子了**：`applyShotRedo` 先清掉 `params.seed`（其它参数保留），`stableShotSeed` / `resolveShotSeed` 把镜头 `rev` 算进派生种子 —— rev 自增（上一次回退 +1）后同一镜按新 rev 得到不同的种子；此前 `rev` 只被 run 规划器当「重做信号」读，种子链完全不看它，两次 gacha 大概率拿到逐像素相同的图。reprompt 走同一份退回语义（同样换种子），并同步更新了 `workshop_regenerate_shot` 的工具描述与注释。rev 为 0 / 缺省时的派生值与旧口径逐位相同（不改变既有镜头的种子）。

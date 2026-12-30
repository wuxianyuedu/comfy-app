## Fixed

- 评审不合格后的抽卡重出（`applyShotRedo` / `applyReprompt` 复用）改为写入新的随机 `params.seed` 并清掉旧草图预览，连续两次 gacha 重出不再沿用旧种子复现同一张图；草图与正式图仍通过写回的种子共享同一轮种子。
- 同步更新单镜重出相关 MCP 工具描述：`gacha` 与 `reprompt` 两种模式都会换新种子。

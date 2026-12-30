## Fixed

- **工坊 CLI（`pnpm agent:film`）不再静默吞掉未知旗标与非法取值**：未知旗标（含拼错的，例如把 `--visual-bible-file` 少写一截）此前被忽略后照常发请求，现在退 2 并提示最接近的旗标；带值的旗标后面缺值同样退 2；`--approval` 只认 `auto|stage|shot`（此前拼错会落到最宽松的 `auto`）、`--mode` 只认 `gacha|reprompt`、`--poll` / `--timeout` 必须是正整数毫秒、`--size` 必须是 `W:H`、`--clarity` 必须是 `1k|2k|4k|1M|2M|4M`（不分大小写并归一成档位名），非法取值一律退 2、不再沿用默认值；旗标总表（`KNOWN_FLAGS`）成为唯一出处，由用例对着三个解析器逐一对账。`--help` 与使用指南同批更新。

## Fixed

- `workshop_set_characters` 与 `workshop_set_storyboard` 的条目不再要求调用方自造 `id`：省略时由服务端沿用唯一 id 生成器分配 `char_` / `shot_` 前缀新 id，避免复用编造的 `char_1` / `shot_1` 让定妆照、参考图与评审按 id 挂靠时张冠李戴；传入已有 id 仍保持覆盖该条的语义。
- `workshop_set_storyboard` 的每镜 `index` 改为可省略，缺省时按数组顺序自动补 1..N；显式传入的 index 保留原值，不要求从 1 连续。
- 两个工具入参 schema 的 `id` / `index` 补 `.describe()` 说明省略与覆盖语义、镜号补齐与重复提示，工具描述补最小可用条目示例。

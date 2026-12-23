## Added

- **agent:film 成片参数贯通（#7031）**：`run.start` 新增 `visualBible` / `negativeExtra` / `styleSlug` / `size`（`{ ratio, clarity, multiple? }`）/ `fps` / `scriptMarkdown`，随 run 持久化并在执行链路贯通：逐镜生图优先用 `run.size` 且并入视觉圣经与负面清单；逐镜视频与成片传给 `createFilmFromProject`（风格锚并入逐镜提示词并落影片 `styleSlug`）；`scriptMarkdown` 在起跑前直写项目剧本，跳过 LLM 扩写。CLI 同步提供 `--visual-bible-file` / `--negative-extra` / `--style` / `--size` / `--clarity` / `--fps` / `--script-file`，并在本地校验 `--idea` 500 字符上限；旧 run 行缺新字段时按默认值读出、行为不变。

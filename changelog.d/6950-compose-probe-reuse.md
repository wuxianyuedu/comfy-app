## Changed

- **代码成片合成复用成片质量探针**：`compose-codefilm.ts` 删除自带的 `probeDurationSeconds`（自写 `spawn` + JSON 解析）与其过期注释，改复用 `~/server/film/film-quality` 的 `probeFilm`（`FFPROBE_SPAWN_STDIO` 唯一出处）；`ComposeCodeFilmDeps.probeDuration` 注入面保留，合成侧的 ±0.35s 时长容差判据不变。

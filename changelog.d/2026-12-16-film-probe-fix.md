## Fixed

- **成片质量闸的 ffprobe 探针永远量不到**：`probeFilm` 用 `stdio: "ignore"` 让 `cp.stdout === null`，JSON 恒解析失败、质量闸静默「没量到」。改为 `["ignore","pipe","ignore"]`（常量 `FFPROBE_SPAWN_STDIO` 唯一出处），并加回归用例钉住 pipe 形态；行为影响：成片合成后 `checkFilmQuality` / `checkDeliveryPromise` / `runFilmAudit` 从「从未执行」变为「真的执行」，如报硬错属预期。

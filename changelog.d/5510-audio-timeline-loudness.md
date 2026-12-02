## Added

- 音频制作链纯函数层（ISSUE #5510 / #5486 G-AUDIO）：`audioDialogueTracks` 从镜头生成对白分轨条目（口型 / 字幕同源时间轴）；`loudnessVerdict` 对成片响度实测给出「达标 / 待归一 / 没实测」结论（默认 -14 LUFS）。TTS / 口型生成与分轨导出由后续切片接现有模型 / ffmpeg 链。

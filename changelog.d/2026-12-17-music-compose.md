## Added

代码成片配乐第二切片：合同 `render.musicRef: "dusk"` 时，`composeCodeFilm` 按成片时长调用 Blender `score.py` 生成确定性 WAV，并二次 mux（视频 copy + aac 音轨，`-shortest`）；配乐生成 / 混流失败中止交付且不回写成片。用例覆盖音乐路径（两次 ffmpeg 调用 + aac）与失败路径。

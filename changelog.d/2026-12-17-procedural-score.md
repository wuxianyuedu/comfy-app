## Added

代码成片程序化配乐（第一切片）：移植纯 numpy 合成引擎（`engine/music.py`）并新增 `engine/score.py`（`dusk` 预设：和弦垫 / 拨弦 / 钟琴 / 主题 / 软底鼓 / 风）与 CLI `scripts/renderer/blender/score.py`；同参数生成的 WAV 逐字节一致（sha256 相同），240 秒 48kHz 立体声、峰值 0.85、分段 RMS 非零；mux 进 4 分钟片后 ffprobe 出现 aac 音轨。

"""配乐生成 CLI（Blender 无头）：`blender -b --factory-startup --python score.py -- out.wav seconds preset`。

完成后打印一行 `SCORE {...}` JSON：时长 / 采样率 / 声道 / 峰值 / 分段 RMS，便于 PR 与门禁之外的复验。
"""

import json
import os
import sys
import wave

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import numpy as np  # noqa: E402

from engine import score  # noqa: E402


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if len(argv) < 2:
        raise SystemExit("用法：-- <out.wav> <seconds> [preset]")
    out, seconds = argv[0], float(argv[1])
    preset = argv[2] if len(argv) > 2 else "dusk"
    path = score.render_score(out, seconds, preset)
    if path is None:
        print("SCORE", json.dumps({"path": None, "preset": preset}))
        return
    with wave.open(path, "rb") as fh:
        frames = fh.getnframes()
        rate = fh.getframerate()
        channels = fh.getnchannels()
        raw = fh.readframes(frames)
    data = np.frombuffer(raw, dtype="<i2").reshape(-1, channels) / 32768.0
    peak = float(np.max(np.abs(data)))
    segments = int(min(6, max(1, seconds // 10)))
    rms = [round(float(np.sqrt(np.mean(data[i * len(data) // segments:(i + 1) * len(data) // segments] ** 2))), 4) for i in range(segments)]
    print(
        "SCORE",
        json.dumps(
            {
                "path": path,
                "preset": preset,
                "seconds": round(frames / rate, 3),
                "rate": rate,
                "channels": channels,
                "peak": round(peak, 3),
                "rms_segments": rms,
            }
        ),
    )


if __name__ == "__main__":
    main()

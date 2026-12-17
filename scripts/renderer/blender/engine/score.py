"""程序化配乐生成（第一版）：确定性的 48kHz 立体声谱面。

预设：
- `dusk` —— 黄昏 / 室内：80 BPM、3s 一小节、8 小节循环（F–Dm–B♭–C）；
  垫底和弦 + 拨弦琶音 + 稀疏钟琴 + 后半段软底鼓 + 极轻风。
- `night` —— 夜晚：同 80 BPM，小调循环（Am–F–C–G），无鼓、钟琴更稀、风更轻。
- `none` —— 不生成（返回 None，调用方跳过）。

同一 `(seconds, preset)` 两次生成的 WAV 逐字节一致：噪声全走固定 seed，
拨弦的初始噪声由频率决定，不读运行时随机状态（与引擎「每帧纯函数」一致）。
"""

import math

import numpy as np

from engine import music

BAR = 3.0  # 80 BPM、4/4
_NIGHT_CHORDS = (
    (("A3", "C4", "E4"), "A2"),
    (("F3", "A3", "C4"), "F2"),
    (("C3", "E3", "G3"), "C2"),
    (("G3", "B3", "D4"), "G2"),
)
_CHORDS = (
    (("F3", "A3", "C4"), "F2"),
    (("D3", "F3", "A3"), "D2"),
    (("Bb2", "D3", "F3"), "Bb1"),
    (("C3", "E3", "G3"), "C2"),
    (("F3", "A3", "C4"), "F2"),
    (("D3", "F3", "A3"), "D2"),
    (("Bb2", "D3", "F3"), "Bb1"),
    (("C3", "E3", "G3"), "C2"),
)
_MOTIF = (
    (0.0, "C5", 0.9),
    (1.1, "D5", 0.9),
    (2.2, "F5", 1.5),
    (3.8, "E5", 0.8),
    (4.8, "D5", 0.8),
    (5.8, "C5", 1.2),
)
_BELLS = ("C6", "A5", "F5", "D6")


def render_score(path, seconds, preset="dusk"):
    """生成一段 `seconds` 秒的配乐并写 WAV；`none` 返回 None。"""
    if preset == "none":
        return None
    if preset not in ("dusk", "night"):
        raise ValueError(f"未知配乐预设 {preset!r}（内置只有 dusk / night / none）")
    seconds = float(seconds)
    if seconds <= 0:
        raise ValueError("配乐时长必须大于 0")

    n = int(round(seconds * music.SR))
    buf = np.zeros((2, n))
    bars = int(math.ceil(seconds / BAR)) + 1
    lead_every = 8
    kick_from = int(bars * 0.4)

    night = preset == "night"
    chords = _NIGHT_CHORDS if night else _CHORDS
    for bar in range(bars):
        start = bar * BAR
        if start >= seconds:
            break
        notes, bass = chords[bar % len(chords)]
        freqs = [music.hz(note) for note in notes]
        music.add(buf, start, music.pad(freqs, BAR * 1.02, amp=0.045 if night else 0.05))
        music.add(buf, start, music.pad([music.hz(bass)], BAR * 1.02, amp=0.04 if night else 0.045))
        # 拨弦琶音：每小节四下，纸片一样的清脆起音
        for k, note in enumerate((notes[0], notes[1], notes[2], notes[1])):
            music.add(buf, start + k * BAR / 4.0, music.pluck(music.hz(note) * 2.0, 0.45, amp=0.06 if night else 0.1))
        # 钟琴：每 4 小节一记，交替高音
        if bar % (8 if night else 4) == 0:
            music.add(buf, start + 0.15, music.bell(music.hz(_BELLS[(bar // 4) % len(_BELLS)]), 2.2, amp=0.04 if night else 0.05))
        # 主题：每 8 小节出现一次
        if bar % lead_every == 0 and bar >= lead_every:
            for offset, note, dur in _MOTIF:
                music.add(buf, start + offset, music.lead(music.hz(note), dur, amp=0.085))
        # 后半段软底鼓：每小节一下心跳
        if bar >= kick_from and not night:
            music.add(buf, start, music.kick(0.45, amp=0.12))

    music.add(buf, 0.0, music.wind(seconds, amp=0.012 if night else 0.018, seed=3))
    buf = music.reverb(buf, music.reverb_ir(), wet=0.22)
    buf = music.master(buf, peak=0.85, fade_in=1.5, fade_out=3.0)
    music.write_wav(path, buf)
    return path

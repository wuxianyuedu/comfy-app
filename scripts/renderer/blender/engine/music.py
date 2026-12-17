"""配乐合成（纯 numpy）：加法/正弦音色、Karplus-Strong 拨弦、FM 钟、滤波噪声，混响用合成脉冲响应做卷积。

只在 Blender 的 Python 里跑（本仓约定的运行宿主自带 numpy；系统 Python 没有）。
采样率 48 kHz、立体声，写出 16-bit WAV。

用法：score 里把事件写成 (乐器, 起秒, 时长, 音高, 增益)，依次 add 进一条总线，再混响、归一化、写盘。
"""

import math
import wave

import numpy as np

SR = 48000
_NOTE = {"C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11}
_FLAT = {"Cb": "B", "Db": "C#", "Eb": "D#", "Fb": "E", "Gb": "F#", "Ab": "G#", "Bb": "A#"}


def hz(note):
    """'F4' / 'A#3' / 'Bb3' → 频率（等律，A4 = 440）。"""
    name = note.strip()
    step = name[:-1]
    step = _FLAT.get(step, step)
    semis = _NOTE[step] + 12 * (int(name[-1]) + 1)       # MIDI 编号
    return 440.0 * 2.0 ** ((semis - 69) / 12.0)


def _t(dur):
    return np.arange(int(dur * SR)) / SR


def adsr(dur, attack=0.01, release=0.2, hold=0.7, sr=SR):
    """线性起振 + 保持 + 指数收尾的包络（0..1）。"""
    n = int(dur * sr)
    out = np.ones(n)
    a = min(max(1, int(attack * sr)), n)
    out[:a] = np.linspace(0.0, 1.0, a)
    r = min(max(1, int(release * sr)), n - a)
    if r > 0:
        out[n - r:] *= np.exp(-np.linspace(0.0, 4.0, r)) * hold
    return out


def pad(freqs, dur, amp=0.12, attack=0.6, release=1.2, spread=0.004):
    """垫底的和弦：每个音三路略微失谐的正弦、叠四个泛音，左右错开做宽。

    三路里两路分别只进左/右（±detune），一路居中两声道各半——这样左右电平相等，和弦不会被拉偏。
    """
    n = int(dur * SR)
    t = _t(dur)
    env = adsr(dur, attack, release)
    left = np.zeros(n)
    right = np.zeros(n)
    mid = np.zeros(n)
    for k, f in enumerate(freqs):
        voices = {}
        for det in (-spread, 0.0, spread):
            sig = np.zeros(n)
            for h in range(1, 5):
                sig += np.sin(2.0 * np.pi * f * (1.0 + det) * h * t + 0.37 * h * k) / h ** 1.7
            voices[det] = sig
        left += voices[-spread]
        right += voices[spread]
        mid += voices[0.0]
    out = np.stack([left + 0.5 * mid, right + 0.5 * mid])
    return out * (env * amp / (1.5 * max(1, len(freqs))))


def _lowpass(sig, cutoff, sr=SR):
    """一阶低通（频域实现，别在时域里写逐样本循环）：1 / (1 + (f/c)^2)。"""
    spec = np.fft.rfft(sig)
    f = np.fft.rfftfreq(len(sig), 1.0 / sr)
    spec /= 1.0 + (f / cutoff) ** 2
    return np.fft.irfft(spec, len(sig))


def pluck(freq, dur, amp=0.2, bright=0.5, decay=0.996, cutoff=2600.0):
    """Karplus-Strong 拨弦：噪声在延迟线里反复低通、衰减——纸的清脆折响。

    cutoff 是输出低通（Hz）：只靠延迟线里的低通压不住起振那一下的宽带噪声，
    满亮度的拨弦在频谱上是一片 5~6 kHz 的嘶声（实测），听着是噪声不是纸。
    """
    period = max(2, int(SR / freq))
    rng = np.random.default_rng(abs(hash(round(freq, 3))) % (2 ** 32))
    buf = rng.uniform(-1.0, 1.0, period)
    mix = 0.5 + 0.5 * bright                     # bright 越大越亮
    buf = mix * buf + (1.0 - mix) * np.roll(buf, 1)
    n = int(dur * SR) + period
    out = np.zeros(n)
    for j in range(0, n - period, period):
        out[j:j + period] = buf
        buf = decay * 0.5 * (buf + np.roll(buf, 1))
    out = _lowpass(out[:int(dur * SR)], cutoff)
    out *= adsr(dur, 0.002, min(0.35, dur * 0.5), 0.35)
    return np.stack([out, out]) * amp * 0.5


def bell(freq, dur, amp=0.2):
    """非谐波加法钟（钟琴）：1 / 2.76 / 5.40 / 8.93 倍频，高次衰减更快。"""
    t = _t(dur)
    out = np.zeros_like(t)
    for ratio, gain, decay in ((1.0, 1.0, 1.4), (2.76, 0.5, 2.6), (5.40, 0.25, 4.2), (8.93, 0.12, 6.0)):
        out += gain * np.sin(2.0 * np.pi * freq * ratio * t) * np.exp(-decay * t)
    out *= adsr(dur, 0.003, min(0.5, dur * 0.6), 0.25)
    return np.stack([out, out]) * amp * 0.5


def lead(freq, dur, amp=0.16, vib=0.0035, vib_rate=5.2):
    """旋律声部：正弦为主、少量奇次泛音，带轻微颤音和圆滑的起落。"""
    t = _t(dur)
    wobble = 1.0 + vib * np.sin(2.0 * np.pi * vib_rate * t + 0.4)
    phase = 2.0 * np.pi * freq * np.cumsum(wobble) / SR
    out = np.sin(phase)
    for h in (3, 5, 7):
        out += np.sin(phase * h) / (h ** 2.1) * 0.5
    out *= adsr(dur, 0.05, min(0.5, dur * 0.55), 0.55)
    return np.stack([out, out]) * amp * 0.7


def _band_noise(dur, lo, hi, amp, seed=1):
    """带通噪声（频域切一刀）：气声、风、沙锤。"""
    n = int(dur * SR)
    rng = np.random.default_rng(seed)
    spec = np.fft.rfft(rng.normal(0.0, 1.0, n))
    f = np.fft.rfftfreq(n, 1.0 / SR)
    spec[(f < lo) | (f > hi)] = 0.0
    sig = np.fft.irfft(spec, n)
    sig /= max(1e-9, np.max(np.abs(sig)))
    sig *= adsr(dur, min(0.1, dur * 0.3), min(0.4, dur * 0.6), 0.4)
    return np.stack([sig, sig]) * amp


def wind(dur, amp=0.05, seed=3):
    """极轻的风声：带通噪声 + 慢速起伏。"""
    out = _band_noise(dur, 220.0, 1800.0, amp, seed)
    t = _t(dur)
    out *= 0.55 + 0.45 * np.sin(2.0 * np.pi * 0.13 * t + 1.1)
    return out


def kick(dur=0.5, amp=0.22):
    """软底鼓：60 Hz 扫到 36 Hz，快衰减。"""
    t = _t(dur)
    f = 60.0 * np.exp(-t * 22.0) + 36.0
    sig = np.sin(2.0 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 9.0)
    return np.stack([sig, sig]) * amp


def add(buf, start, sig, gain=1.0, pan=0.0):
    """把信号混进总线。pan ∈ [-1, 1]，等功率分配左右。"""
    i = int(start * SR)
    n = min(sig.shape[1], buf.shape[1] - i)
    if i < 0 or n <= 0:
        return buf
    left = math.sqrt(0.5 * (1.0 - pan))
    right = math.sqrt(0.5 * (1.0 + pan))
    buf[0, i:i + n] += sig[0, :n] * gain * left
    buf[1, i:i + n] += sig[1, :n] * gain * right
    return buf


def reverb_ir(seconds=2.6, decay=0.55, cutoff=5200.0, seed=7):
    """合成脉冲响应：指数衰减噪声，高频先掉（空气吸收），左右不相关。"""
    n = int(seconds * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(seed)
    out = []
    for _ in range(2):
        sig = rng.normal(0.0, 1.0, n) * np.exp(-t / decay)
        spec = np.fft.rfft(sig)
        f = np.fft.rfftfreq(n, 1.0 / SR)
        spec /= 1.0 + (f / cutoff) ** 2
        sig = np.fft.irfft(spec, n)
        out.append(sig / max(1e-9, np.max(np.abs(sig))))
    return np.stack(out)


def _fft_conv(x, h):
    n = len(x) + len(h) - 1
    size = 1 << (n - 1).bit_length()
    return np.fft.irfft(np.fft.rfft(x, size) * np.fft.rfft(h, size), size)[:len(x)]


def reverb(buf, ir, wet=0.25):
    """与合成脉冲响应做卷积混响。归一化按 IR 长度的平方根，长短不同也保持同一湿声量级。"""
    out = np.zeros_like(buf)
    for ch in range(2):
        out[ch] = _fft_conv(buf[ch], ir[ch]) / math.sqrt(len(ir[ch]))
    return (1.0 - wet) * buf + wet * out


def master(buf, peak=0.89, fade_in=0.8, fade_out=2.0, drive=0.85):
    """总线收尾：淡入淡出、轻度软削波、归一化到目标峰值。"""
    n = buf.shape[1]
    env = np.ones(n)
    fi, fo = int(fade_in * SR), int(fade_out * SR)
    if fi:
        env[:fi] = np.linspace(0.0, 1.0, fi) ** 1.5
    if fo:
        env[n - fo:] = np.linspace(1.0, 0.0, fo) ** 1.2
    buf = np.tanh(buf * drive) / math.tanh(drive)
    buf = buf * env
    peak_now = np.max(np.abs(buf))
    if peak_now > 0:
        buf *= peak / peak_now
    return buf


def write_wav(path, buf, sr=SR):
    data = (np.clip(buf.T, -1.0, 1.0) * 32767.0).astype("<i2")
    with wave.open(path, "wb") as fh:
        fh.setnchannels(2)
        fh.setsampwidth(2)
        fh.setframerate(sr)
        fh.writeframes(data.tobytes())
    return path

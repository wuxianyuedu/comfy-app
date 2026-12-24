/**
 * 工坊成片的程序化配乐：把代码成片的 `dusk` / `night` 两套气质做成确定性 WAV 循环
 * （48kHz 立体声 16-bit），不依赖 Blender / 外部模型，自主成片没有上传配乐时也能有 BGM。
 */
import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

import { clamp } from "~/lib/clamp";
import { filmBgmRoot } from "~/lib/media/output-paths";
import type { BgmPresetId } from "~/lib/film/bgm-library";

const SAMPLE_RATE = 48_000;
const CHANNELS = 2;
const LOOP_SECONDS = 12;
const TWO_PI = Math.PI * 2;

const CHORDS: Record<BgmPresetId, ReadonlyArray<ReadonlyArray<number>>> = {
  /* 黄昏：F–Dm–B♭–C，每和弦 3 秒。 */
  dusk: [
    [174.61, 220, 261.63],
    [146.83, 174.61, 220],
    [116.54, 146.83, 174.61],
    [130.81, 164.81, 196],
  ],
  /* 夜晚：Am–F–C–G，小调色彩更安静。 */
  night: [
    [220, 261.63, 329.63],
    [174.61, 220, 261.63],
    [130.81, 164.81, 196],
    [196, 246.94, 293.66],
  ],
};

function roundSample(value: number): number {
  const bounded = clamp(value, -1, 1);
  return Math.round(bounded * 32_767);
}

/** 每个采样点的确定性合成（无随机数）：三音和弦垫底 + 轻微八度泛音 + 缓慢包络。 */
function sampleAt(preset: BgmPresetId, index: number): number {
  const t = index / SAMPLE_RATE;
  const barIndex = Math.floor(t / 3) % CHORDS[preset].length;
  const barTime = t % 3;
  const chord = CHORDS[preset][barIndex] ?? CHORDS[preset][0] ?? [220];
  const attack = Math.min(1, barTime / 0.35);
  const release = Math.min(1, (3 - barTime) / 0.45);
  const envelope = clamp(Math.min(attack, release), 0, 1);
  let sum = 0;
  for (let note = 0; note < chord.length; note += 1) {
    const freq = chord[note] ?? 220;
    const phase = TWO_PI * freq * t + note * 0.7;
    sum += Math.sin(phase) * 0.22 + Math.sin(phase * 2) * 0.05;
  }
  const pulse = 1 + 0.08 * Math.sin(TWO_PI * (1 / 3) * t);
  const weight = preset === "night" ? 0.55 : 0.7;
  return sum * envelope * pulse * weight;
}

/** 确定性程序化配乐 WAV 字节（同 preset 逐字节一致，测试可直比对）。 */
export function renderProceduralBgmWav(preset: BgmPresetId): Buffer {
  const frames = SAMPLE_RATE * LOOP_SECONDS;
  const dataBytes = frames * CHANNELS * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(CHANNELS, 22);
  buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(SAMPLE_RATE * CHANNELS * 2, 28);
  buf.writeUInt16LE(CHANNELS * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < frames; i += 1) {
    const value = sampleAt(preset, i);
    const offset = 44 + i * 4;
    buf.writeInt16LE(roundSample(value), offset);
    buf.writeInt16LE(roundSample(value), offset + 2);
  }
  return buf;
}

/** 确保预设 WAV 已落到 BGM 目录并返回绝对路径（已存在则复用）。 */
export async function ensureProceduralBgmFile(
  preset: BgmPresetId,
  root: string = filmBgmRoot(),
): Promise<string> {
  const file = path.join(root, `preset-${preset}.wav`);
  const exists = await fs
    .stat(file)
    .then((stat) => stat.isFile())
    .catch(() => false);
  if (exists) {
    return file;
  }
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(file, renderProceduralBgmWav(preset));
  return file;
}

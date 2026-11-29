/** RenderPlan → ffmpeg 滤镜图（P3-B 第一阶段的纯逻辑）。
 *
 *  用 ffmpeg 自带的 `color` / `drawbox` / `drawtext` 把 RenderPlan 的实体与姿态
 *  画成逐帧视频，**不引入 three / 浏览器、不在服务端执行任何用户代码** ——
 *  合同是声明式数据，这里把它翻译成固定形状的 argv（无 shell、无 eval）。
 *
 *  这是「先 ffmpeg 后 Three.js」路线的前半段：后续 Three.js worker 直接消费
 *  同一份 RenderPlan 作为可切换后端。 */
import { clamp } from "~/lib/clamp";
import { fixed } from "~/lib/number-format";
import type { RenderPlan } from "./render-plan";

/** 渲染尺寸档（避免超大画布把 ffmpeg 拖死）。 */
export const RENDER_SIZES = { height: 720, width: 1280 } as const;

/** 一条已编译的 ffmpeg 调用（argv 固定形状，测试可直接断言）。 */
export type FfmpegRenderCommand = {
  args: Array<string>;
  /** 滤镜图的文字形式，便于日志与排错。 */
  filter: string;
};

/** 转义 drawtext 的 text 值：ffmpeg 滤镜里 `\` `:` `'` 都需转义。 */
function escapeText(value: string): string {
  return value
    .replaceAll("\\", String.raw`\\`)
    .replaceAll(":", String.raw`\:`)
    .replaceAll("'", String.raw`\'`);
}

/** RenderPlan → ffmpeg argv。
 *
 *  画面：深色背景 + 每个实体一个 drawbox（位置取自 layout，颜色按 id 的稳定哈希）
 *  + 每帧的姿态文字（drawtext 带 `between(t,…)` 时间窗）。输出 h264/mp4。
 *  时长 = totalFrames / fps，上限 60s（成本闸）。 */
export function compileFfmpegRender(
  plan: RenderPlan,
  /** ffmpeg 直接写入的目标 mp4 路径（由调用方经输出路径出口算出，不经 shell）。 */
  outputPath: string,
): FfmpegRenderCommand {
  const { height, width } = RENDER_SIZES;
  const duration = clamp(plan.totalFrames / plan.fps, 0.1, 60);
  const filters: Array<string> = [`color=c=0x0A0A0F:s=${width}x${height}:d=${duration}`];

  for (const entity of plan.entities) {
    const hue = stableHue(entity.id);
    const boxW = clamp(Math.round(entity.size.width * 60), 20, 240);
    const boxH = clamp(Math.round(entity.size.height * 60), 20, 360);
    const x = clamp(Math.round(entity.position.x * 60), 0, width - boxW);
    const y = clamp(Math.round(entity.position.y * 60), 0, height - boxH);
    filters.push(`drawbox=x=${x}:y=${y}:w=${boxW}:h=${boxH}:color=${hue}@0.85:t=fill`);
  }

  for (const frame of plan.frames) {
    const start = frame.frame / plan.fps;
    const end = (frame.frame + 1) / plan.fps;
    const text = escapeText(frame.pose.slice(0, 48));
    const startText = fixed(start, 3) ?? "0.000";
    const endText = fixed(end, 3) ?? "0.000";
    filters.push(
      `drawtext=text='${text}':fontcolor=white:fontsize=24:x=24:y=24:enable='between(t,${startText},${endText})'`,
    );
  }

  const filter = filters.join(",");
  return {
    args: [
      "-y",
      "-f",
      "lavfi",
      "-i",
      filter,
      "-t",
      fixed(duration, 3) ?? "0.100",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      outputPath,
    ],
    filter,
  };
}

/** 由实体 id 生成稳定的颜色（同一 id 每次渲染颜色一致，便于跨镜辨认）。 */
function stableHue(id: string): string {
  let hash = 0;
  for (const ch of id) {
    hash = (hash * 31 + ch.charCodeAt(0)) % 360;
  }
  const palette = ["0x7C5CFC", "0xFF5CA8", "0x38BDF8", "0x34D399", "0xFBBF24"];
  return palette[hash % palette.length] ?? "0x7C5CFC";
}

/** FR-TM-05 预览水印：文本由被分享者标识与时间组成，经 ffmpeg drawtext 烧入预览档。 */

export const WATERMARK_FONT_ENV = "COMFYAPP_WATERMARK_FONT";

export type ShareWatermarkInput = {
  expiresAt: Date;
  generatedAt: Date;
  recipient: string;
};

/** 水印文本（含被分享者标识、生成时间与有效期）。空标识回落为「未署名」。 */
export function buildShareWatermarkText(input: ShareWatermarkInput): string {
  const recipient = input.recipient.trim() === "" ? "未署名" : input.recipient.trim();
  return [
    "仅限预览",
    recipient,
    input.generatedAt.toISOString(),
    `有效期至 ${input.expiresAt.toISOString()}`,
  ].join(" · ");
}

/** ffmpeg filtergraph 里的路径转义：统一用 `/`，并转义 `:` 与单引号。 */
export function escapeDrawtextPath(filePath: string): string {
  return filePath
    .split(String.fromCharCode(92))
    .join("/")
    .replaceAll(":", String.raw`\:`)
    .replaceAll("'", String.raw`\'`);
}

/** 解析 CJK 字体候选：显式配置优先，其次当前平台已知中文字体路径。 */
export function buildWatermarkFontCandidates(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): Array<string> {
  const out: Array<string> = [];
  const seen = new Set<string>();
  const push = (candidate: string): void => {
    const normalized = candidate.trim();
    if (normalized !== "" && !seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  };
  const explicit = env[WATERMARK_FONT_ENV];
  if (explicit !== undefined) {
    push(explicit);
  }
  if (platform === "win32") {
    const windir = (
      [env["WINDIR"], env["SystemRoot"]]
        .map((value) => value?.trim())
        .find((value) => value !== undefined && value !== "") ?? String.raw`C:\Windows`
    ).replace(/[\\/]+$/u, "");
    for (const name of ["msyh.ttc", "msyh.ttf", "simhei.ttf", "Deng.ttf", "simsun.ttc"]) {
      push([windir, "Fonts", name].join(String.fromCharCode(92)));
    }
  } else if (platform === "darwin") {
    push("/System/Library/Fonts/PingFang.ttc");
    push("/System/Library/Fonts/STHeiti Medium.ttc");
    push("/System/Library/Fonts/Hiragino Sans GB.ttc");
    push("/Library/Fonts/Arial Unicode.ttf");
  } else {
    push("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc");
    push("/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc");
    push("/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc");
    push("/usr/share/fonts/google-noto-cjk/NotoSansCJK-Regular.ttc");
    push("/usr/share/fonts/opentype/noto/NotoSansCJKsc-Regular.otf");
    push("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc");
    push("/usr/share/fonts/truetype/wqy/wqy-microhei.ttc");
  }
  return out;
}

/** 预览档的 drawtext 滤镜（从 textfile 读水印文本，显式指定 CJK 字体避免方框）。 */
export function buildWatermarkFilter(textFilePath: string, fontFilePath: string): string {
  return [
    `drawtext=fontfile='${escapeDrawtextPath(fontFilePath)}'`,
    `textfile='${escapeDrawtextPath(textFilePath)}'`,
    "expansion=none",
    "fontcolor=white@0.75",
    "fontsize=24",
    "box=1",
    "boxcolor=black@0.45",
    "boxborderw=12",
    "x=w-tw-24",
    "y=h-th-24",
  ].join(":");
}

/** 重新编码预览档并把水印烧进画面；原母版文件不改动。 */
export function buildWatermarkFfmpegArgs(input: {
  fontFilePath: string;
  sourcePath: string;
  targetPath: string;
  textFilePath: string;
}): Array<string> {
  return [
    "-y",
    "-i",
    input.sourcePath,
    "-vf",
    buildWatermarkFilter(input.textFilePath, input.fontFilePath),
    "-map",
    "0:v:0",
    "-map",
    "0:a?",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "23",
    "-c:a",
    "copy",
    "-movflags",
    "+faststart",
    input.targetPath,
  ];
}

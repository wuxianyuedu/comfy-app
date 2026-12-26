/** FR-TM-05 预览水印：文本由被分享者标识与时间组成，经 ffmpeg drawtext 烧入预览档。 */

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

/** 预览档的 drawtext 滤镜（从 textfile 读水印文本，避免中文标点被 filtergraph 吃掉）。 */
export function buildWatermarkFilter(textFilePath: string): string {
  return [
    `drawtext=textfile='${escapeDrawtextPath(textFilePath)}'`,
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
  sourcePath: string;
  targetPath: string;
  textFilePath: string;
}): Array<string> {
  return [
    "-y",
    "-i",
    input.sourcePath,
    "-vf",
    buildWatermarkFilter(input.textFilePath),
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

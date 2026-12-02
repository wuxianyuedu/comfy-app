/**
 * 交付包清单与缺口核验（ISSUE #5509 / G-DELIVER / #5486）：纯函数层。
 *
 * 一次交付包由哪些 kind 文件组成，以及必填 kind 里缺了哪些 → 缺口清单。文件内容组装
 * （ffmpeg 导出、平台预设写入）由后续切片接 IO；交付自检判据复用 `src/server/film/film-audit`。
 */
/** 交付包必填文件种类：成片 / 字幕 / 分轨音频 / 分镜表 / 资产清单 / 提示词-种子-模型清单。 */
export const DELIVERY_PACKAGE_REQUIRED_KINDS = [
  "final-video",
  "subtitle",
  "audio",
  "storyboard",
  "assets",
  "provenance",
] as const;

export type DeliveryPackageKind = (typeof DELIVERY_PACKAGE_REQUIRED_KINDS)[number];

export type DeliveryPackageFile = {
  kind: DeliveryPackageKind;
  path: string;
};

export type DeliveryPackageInput = {
  /** 资产清单路径；缺省 = 交付包缺资产清单。 */
  assetsPath?: string | null;
  /** 分轨音频路径列表；缺省 / 空 = 交付包缺音频。 */
  audioPaths?: ReadonlyArray<string>;
  /** 成片路径；缺省 = 交付包缺成片。 */
  finalVideoPath?: string | null;
  /** 提示词 / seed / 模型清单路径；缺省 = 交付包缺 provenance。 */
  provenancePath?: string | null;
  /** 分镜表路径；缺省 = 交付包缺分镜表。 */
  storyboardPath?: string | null;
  /** 同源字幕（stem / 路径）；缺省 = 交付包缺字幕。 */
  subtitlePath?: string | null;
};

/**
 * 交付包文件清单：只收「有路径」的文件；空值不进清单，缺口由 `deliveryPackageGaps` 读。
 */
export function deliveryPackageFiles(input: DeliveryPackageInput): Array<DeliveryPackageFile> {
  const files: Array<DeliveryPackageFile> = [];
  const push = (kind: DeliveryPackageKind, filePath: string | null | undefined) => {
    if (typeof filePath === "string" && filePath !== "") {
      files.push({ kind, path: filePath });
    }
  };
  push("final-video", input.finalVideoPath);
  push("subtitle", input.subtitlePath);
  for (const audioPath of input.audioPaths ?? []) {
    push("audio", audioPath);
  }
  push("storyboard", input.storyboardPath);
  push("assets", input.assetsPath);
  push("provenance", input.provenancePath);
  return files;
}

/**
 * 交付包缺口：必填 kind 里没进交付包清单的（顺序固定于 REQUIRED_KINDS）。
 * 交付包未到齐时返回缺口清单，供导出 / 平台预设 / 校验报告据此组装交付包。
 */
export function deliveryPackageGaps(
  files: ReadonlyArray<DeliveryPackageFile>,
): Array<DeliveryPackageKind> {
  const present = new Set<string>(files.map((file) => file.kind));
  return DELIVERY_PACKAGE_REQUIRED_KINDS.filter((kind) => !present.has(kind));
}

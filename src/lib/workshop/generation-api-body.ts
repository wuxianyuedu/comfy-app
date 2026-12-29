/**
 * `generation-api-body.ts` — 工坊 API 生图中继请求体构造。
 *
 * 从 `generation-api-client.ts` 拆出，保持既有字段省略语义不变。
 */

/** API 生图请求的输入形状。 */
export type ImageRelayRequest = {
  /** 统一输入：宽高比（如 "16:9"）/ 百万像素（如 "1.5"）/ 分辨率档（"1k"）/
   *  宽高对齐倍数 / 输入图。合起来就是工坊的尺寸表达 —— 百万像素由
   *  `shotSizeToRelay` 换算下发；分辨率档位名原样带出，
   *  适配器映射了「分辨率」口的远端接口直接拿到 "1k"/"2k"/"4k"。 */
  aspectRatio?: string;
  image?: string;
  /** 参考图组：多张以数组随请求下发；首张另走 `image`
   *  （既有单图适配器不受影响）。 */
  images?: Array<string>;
  megapixels?: string;
  /** 工坊模式码（T2I / I2I / …）：远端模型有该模式适配器时按它翻译字段 */
  mode?: string;
  /** 设置页配置的远端模型名（remoteModel 表按名取连接参数） */
  model?: string;
  multiple?: number;
  negative?: string;
  prompt: string;
  /** 统一输入「分辨率」的取值（清晰度档位名，如 "1k"）。 */
  resolution?: string;
  seed?: number;
  size?: string;
};

function assignNonEmptyString(
  target: Record<string, unknown>,
  key: string,
  value: string | undefined,
): void {
  if (value !== undefined && value !== "") {
    target[key] = value;
  }
}

function assignDefined(target: Record<string, unknown>, key: string, value: unknown): void {
  if (value !== undefined) {
    target[key] = value;
  }
}

export function buildImageRelayBody(
  req: ImageRelayRequest,
  hasDebug: boolean,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    kind: "image",
    prompt: req.prompt,
    negative: req.negative,
    size: req.size,
  };
  assignNonEmptyString(body, "model", req.model);
  assignNonEmptyString(body, "mode", req.mode);
  assignNonEmptyString(body, "aspectRatio", req.aspectRatio);
  assignNonEmptyString(body, "megapixels", req.megapixels);
  assignNonEmptyString(body, "resolution", req.resolution);
  assignDefined(body, "multiple", req.multiple);
  assignNonEmptyString(body, "image", req.image);
  if (req.images !== undefined && req.images.length > 0) {
    body["images"] = req.images;
  }
  /* 种子：此前请求体组装漏了这一键 —— 路由解析得到、
   * 客户端从未发送，用户填的种子静默丢失。 */
  assignDefined(body, "seed", req.seed);
  /* 请求读数：带了 onDebug 就向 relay 要 debug 读数。 */
  if (hasDebug) {
    body["debug"] = true;
  }
  return body;
}

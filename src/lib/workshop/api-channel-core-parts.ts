import type { ApiChannelStored } from "./api-channel-shared";
import { asRecord } from "~/lib/is-record";

/** 把一份可能残缺的配置归一化：字符串字段取默认、path 强制根相对。 */
export function sanitizeChannel(raw: unknown, fallback: ApiChannelStored): ApiChannelStored {
  const src = asRecord(raw) ?? {};
  const str = (key: string): string | undefined => {
    const v: unknown = src[key];
    return typeof v === "string" ? v : undefined;
  };
  const baseUrl = (str("baseUrl") ?? fallback.baseUrl).trim();
  const reqPath = (str("path") ?? fallback.path).trim();
  return {
    baseUrl,
    // 路径必须是根相对，拼接 `${baseUrl}${path}` 才能保持格式正确。
    path: reqPath.startsWith("/") ? reqPath : `/${reqPath}`,
    model: (str("model") ?? fallback.model).trim(),
    apiKey: str("apiKey") ?? fallback.apiKey,
  };
}

/** 生图请求：字段与工坊「统一输入」的对应关系由适配器决定，见调用方。 */
export type ApiImageRequest = {
  /** 统一输入：宽高比 / 百万像素 / 分辨率档（"1k"/"2k"/"4k"）/ 对齐倍数 / 输入图。
   *  分辨率与百万像素是同一「尺寸」口的两种表达：工坊选「分辨率」表达时
   *  `resolution` 带档位名，`megapixels` 仍带换算值 —— 适配器映射了哪个
   *  就下发哪个（相关记录：接口原生认 1k/2k/4k 这类档位的直接映射）。 */
  aspectRatio?: string | undefined;
  image?: string | undefined;
  /** 参考图组（相关记录需求 6/7）：多张以数组下发；首张另走 `image`（既有单图
   *  适配器不受影响）。适配器映射了「图片组」口的远端接口拿到整组。 */
  images?: Array<string>;
  megapixels?: string | undefined;
  /** 工坊模式码（T2I / I2I / …）：有适配器时按它取字段映射 */
  mode?: string | undefined;
  /** 设置页「远端模型」的名字：按 remoteModel 表条目的连接参数直连生图 */
  model?: string;
  multiple?: number | undefined;
  negative?: string;
  prompt: string;
  /** 统一输入「分辨率」的取值（清晰度档位名，如 "1k"）。 */
  resolution?: string;
  /** 统一输入「种子」（相关记录）：非负整数；缺省 = 不带（上游自己摇）。 */
  seed?: number;
  size?: string;
};

/** 视频提交请求（同步 URL 与异步任务两种上游都走它）。 */
export type ApiVideoSubmitRequest = {
  /** 秒数（适配器 duration 输入的直接取值；工坊镜头链路继续传 frames/fps）。 */
  duration?: number | undefined;
  fps?: number | undefined;
  frames?: number | undefined;
  /* 图生视频用的参考首帧图（内联 data URL）。 */
  imageDataUrl?: string | undefined;
  /** 工坊模式码（T2V / I2V …）：远端模型有该模式适配器时按它翻译字段。 */
  mode?: string | undefined;
  /** 设置页「远端模型」的名字：按 remoteModel 表条目的连接参数直连。 */
  model?: string | undefined;
  negative?: string | undefined;
  prompt: string;
  /** 统一输入「种子」：非负整数；缺省 = 不带（上游自己摇）。
   *  与生图 `ApiImageRequest.seed` 同口径。 */
  seed?: number | undefined;
  /** 画幅「WxH」（视频场景尺寸表折算）：与生图 `ApiImageRequest.size` 同口径；
   *  适配器映射了 `size` 口就按映射下发，无适配器经 videoBody 直带。 */
  size?: string;
};

/** 视频提交结果：同步返回 URL，或给一个待轮询的任务 id。 */
export type ApiVideoSubmitResult = {
  /* 上游是「任务式」接口时，用来轮询的任务 id（经 pollVideoViaApi）。 */
  remoteTaskId?: string;
  /* 上游同步返回成品视频时给出的直链 URL。 */
  url?: string;
};

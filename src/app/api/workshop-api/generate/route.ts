// 工坊 API 通道生成中转（POST /api/workshop-api/generate）。契约：
//   图片 { kind:"image", prompt, negative?, size?, aspectRatio?, megapixels?, resolution?, multiple?, image? } → { url }
//   视频 { kind:"video", prompt, image?, frames?, fps?, seed? } → { url?, remoteTaskId? }；轮询 { kind:"video", remoteTaskId } → { url } | { pending:true }
// 中转把提供方 apiKey 留在服务端，并经共享辅助归一化上游响应形状（直给 URL vs b64 vs 异步任务 id）。
import { type NextRequest, NextResponse } from "next/server";

import { requireRequestUser } from "~/server/auth/request-user";
import {
  generateImageViaApi,
  pollVideoViaApi,
  previewImageRequestViaApi,
  previewVideoSubmitViaApi,
  submitVideoViaApi,
} from "~/lib/workshop/api-channel.server";
import type { ApiCallDebugRow } from "~/lib/workshop/api-channel-shared";
import { isErrorResponse, readJsonRecord } from "~/server/lib/request-body";
import { intField, resolveMediaDataUrl, strField } from "~/lib/workshop/media-source.server";
import { apiErrorBody } from "~/lib/api-error";
import { unauthorizedResponse } from "~/server/lib/error-response";
import { rejectCrossOriginWrite } from "~/server/lib/same-origin";
import { rejectOverRateLimit } from "~/server/lib/rest-rate-limit";
import { definedPropsOf } from "~/server/lib/defined-props";

function parseGenerateFields(body: Record<string, unknown>) {
  const kind: unknown = body["kind"];
  const model = strField(body, "model");
  const mode = strField(body, "mode");
  const aspectRatio = strField(body, "aspectRatio");
  const megapixels = strField(body, "megapixels");
  /* 分辨率档位名（"1k"/"2k"/"4k"）：与百万像素同口的另一种
   * 表达，适配器映射了「分辨率」口的远端接口直接拿到它。 */
  const resolution = strField(body, "resolution");
  const multiple = intField(body, "multiple", 1, 512);
  const image = strField(body, "image");
  /* 参考图组：数组形态，每项像 image 一样是可解析来源
   * （data URL / /generated/… / http）。非字符串项丢弃，整组上限 8 张 ——
   * 与单图同口径的宽松界，越界由上游按实际支持处理。 */
  const images = Array.isArray(body["images"])
    ? body["images"]
        .filter((item): item is string => typeof item === "string" && item.trim() !== "")
        .slice(0, 8)
    : undefined;
  const prompt = strField(body, "prompt") ?? "";
  const negative = strField(body, "negative");
  const size = strField(body, "size");
  const remoteTaskId = strField(body, "remoteTaskId");
  const frames = intField(body, "frames", 1, 1000);
  const fps = intField(body, "fps", 1, 120);
  /* 视频秒数（测试页与适配器 duration 输入用）：1~60s 的宽松界 ——
   * 各家视频接口的合法区间不同（如 4~12s），越界由上游报错。 */
  const duration = intField(body, "duration", 1, 60);
  /* 种子（生图 / 视频）：非负整数（0 也是合法种子），
   * 越界/非法 = 没带。两种 relay 通道共用同一解析。 */
  const seed = intField(body, "seed", 0, 4_294_967_295);
  return {
    aspectRatio,
    duration,
    fps,
    frames,
    image,
    images,
    kind,
    megapixels,
    mode,
    model,
    multiple,
    negative,
    prompt,
    remoteTaskId,
    resolution,
    seed,
    size,
  };
}

type GenerateFields = ReturnType<typeof parseGenerateFields>;

function debugCollectorOf(body: Record<string, unknown>) {
  /* 请求读数：请求带 debug:true 时，把「实际发出的请求」
   * （端点 / 请求体 / 状态 / 耗时 / 响应摘要）随响应带回 —— 成功与失败都带，
   * 测试页的请求详情面板靠它展示。工坊链路不带这格，行为不变。 */
  const debugRows: Array<ApiCallDebugRow> = [];
  const collect =
    body["debug"] === true
      ? (row: ApiCallDebugRow) => {
          debugRows.push(row);
        }
      : undefined;
  const payload = () => (debugRows.length > 0 ? { debug: debugRows } : {});
  return { collect, payload };
}

type DebugState = ReturnType<typeof debugCollectorOf>;

function imageRequestOfFields(fields: GenerateFields) {
  return {
    prompt: fields.prompt,
    mode: fields.mode,
    aspectRatio: fields.aspectRatio,
    megapixels: fields.megapixels,
    ...definedPropsOf({
      negative: fields.negative,
      size: fields.size,
      model: fields.model,
      resolution: fields.resolution,
      multiple: fields.multiple,
      seed: fields.seed,
      image: fields.image,
      images: fields.images,
    }),
  };
}

function videoRequestOf(fields: GenerateFields, imageDataUrl: string | undefined) {
  return {
    prompt: fields.prompt,
    negative: fields.negative,
    imageDataUrl,
    frames: fields.frames,
    fps: fields.fps,
    model: fields.model,
    mode: fields.mode,
    ...definedPropsOf({
      duration: fields.duration,
      /* 种子：视频 relay 与生图同口径承接。 */
      seed: fields.seed,
    }),
  };
}

async function resolveImageDataUrlOf(
  image: string | undefined,
  origin: string,
): Promise<string | undefined> {
  return image !== undefined && image !== "" ? await resolveMediaDataUrl(image, origin) : undefined;
}

async function previewResponseOf(req: NextRequest, fields: GenerateFields) {
  /* 「准备请求」预览（dryRun）：走与真实发送**同一套**解析与组装
   * （preview*ViaApi），但不真正调用上游 —— 返回的 debug 行就是「实际会发出去
   * 的请求」（端点 + 适配器翻译后的请求体）。测试页点生成前显示的就是它。 */
  try {
    if (fields.kind === "image") {
      const row = await previewImageRequestViaApi(imageRequestOfFields(fields));
      return NextResponse.json({ url: null, debug: [row] });
    }
    if (fields.kind === "video") {
      const imageDataUrl = await resolveImageDataUrlOf(fields.image, new URL(req.url).origin);
      const row = await previewVideoSubmitViaApi(videoRequestOf(fields, imageDataUrl));
      return NextResponse.json({ debug: [row] });
    }
    return NextResponse.json({ error: "kind 必须是 image 或 video" }, { status: 400 });
  } catch (error) {
    /* 预览失败（模型没地址 / 通道未配置等）把可读原因带回 —— 前端据此不显示。 */
    return NextResponse.json({ ...apiErrorBody(error, "请求预览失败") }, { status: 502 });
  }
}

async function imageGenerateResponseOf(fields: GenerateFields, debug: DebugState) {
  if (!fields.prompt) {
    return NextResponse.json({ error: "prompt 不能为空" }, { status: 400 });
  }
  const url = await generateImageViaApi(
    imageRequestOfFields(fields),
    debug.collect ? { debug: debug.collect } : {},
  );
  return NextResponse.json({ url, ...debug.payload() });
}

async function pollVideoResponseOf(
  remoteTaskId: string,
  fields: GenerateFields,
  debug: DebugState,
) {
  // 异步提供方的轮询步。model/mode 跟着走：远端模型的任务查询
  // 地址与密钥都在该条目上，轮询要按它构造候选。
  const pollOptions = definedPropsOf({ mode: fields.mode, model: fields.model });
  const result = await pollVideoViaApi(
    remoteTaskId,
    debug.collect ? { debug: debug.collect, ...pollOptions } : pollOptions,
  );
  return NextResponse.json({ ...result, ...debug.payload() });
}

async function submitVideoResponseOf(req: NextRequest, fields: GenerateFields, debug: DebugState) {
  if (!fields.prompt) {
    return NextResponse.json({ error: "prompt 不能为空" }, { status: 400 });
  }
  const imageDataUrl = await resolveImageDataUrlOf(fields.image, new URL(req.url).origin);
  const result = await submitVideoViaApi(
    videoRequestOf(fields, imageDataUrl),
    debug.collect ? { debug: debug.collect } : {},
  );
  return NextResponse.json({ ...result, ...debug.payload() });
}

async function generateResponseOf(req: NextRequest, fields: GenerateFields, debug: DebugState) {
  if (fields.kind === "image") {
    return imageGenerateResponseOf(fields, debug);
  }
  if (fields.kind === "video") {
    if (fields.remoteTaskId !== undefined && fields.remoteTaskId !== "") {
      return pollVideoResponseOf(fields.remoteTaskId, fields, debug);
    }
    return submitVideoResponseOf(req, fields, debug);
  }
  return NextResponse.json({ error: "kind 必须是 image 或 video" }, { status: 400 });
}

async function gateGenerateRequest(req: NextRequest): Promise<Response | null> {
  const user = await requireRequestUser();
  if (!user) {
    return unauthorizedResponse();
  }
  /* 同源闸：写端点统一入口，判据见 ~/server/lib/same-origin。 */
  const crossOrigin = rejectCrossOriginWrite(req);
  if (crossOrigin !== null) {
    return crossOrigin;
  }
  /* 限流：会花钱/外联/拉进程的端点挂滑动窗口（默认 10s/20 次）。 */
  return rejectOverRateLimit(req, "workshop-generate");
}

export async function POST(req: NextRequest) {
  const gate = await gateGenerateRequest(req);
  if (gate !== null) {
    return gate;
  }
  const body = await readJsonRecord(req);
  if (isErrorResponse(body)) {
    return body;
  }
  const fields = parseGenerateFields(body);
  if (body["dryRun"] === true) {
    return previewResponseOf(req, fields);
  }
  const debug = debugCollectorOf(body);
  try {
    return await generateResponseOf(req, fields, debug);
  } catch (error) {
    /* 失败也把已捕获的请求读数带回（上游 4xx/5xx 时用户最需要看到发出去
     * 了什么）；没有任何读数（本地校验失败等）就不带这格。 */
    return NextResponse.json(
      { ...apiErrorBody(error, "API 生成失败"), ...debug.payload() },
      { status: 502 },
    );
  }
}

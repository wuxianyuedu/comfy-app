// ── 视频提交请求体（纯函数，自 api-channel-core 外提）────────────────
// 同步 / 异步上游共用同一份默认请求体；适配器给了 bodyOverride 时不走这里。
// 单独成模块的原因：core 已越过文件长度棘轮基线，本函数自包含、无 IO 依赖，
// 外提同时收编「时长 / 画幅 / 逐镜入参」的透传口径，两个入口（Next / MCP stdio）
// 继续共用同一实现，避免协议分叉。
import type { ApiVideoSubmitRequest } from "./api-channel-core-parts";

/** 视频提交请求体（同步 / 异步上游共用；image 双写兼容两种命名）。
 *  导出给「准备请求」预览用（同 defaultImageBody 的理由）。 */
export function videoBody(req: ApiVideoSubmitRequest, model: string): Record<string, unknown> {
  return {
    model: model === "" ? undefined : model,
    prompt: req.prompt,
    negative_prompt: req.negative === "" ? undefined : req.negative,
    image_url: req.imageDataUrl,
    image: req.imageDataUrl,
    frames: req.frames,
    fps: req.fps,
    /* 时长（秒）：给了才透传（上游通行名 duration；工坊链路缺省继续走 frames/fps）。 */
    duration: req.duration,
    /* 画幅「WxH」：空串显式归一为 undefined（与 defaultImageBody 的 size 同口径）。 */
    size: req.size === "" ? undefined : req.size,
    /* 种子：填了才带，字段名用远端接口的通行名
     * （与 defaultImageBody 的 seed 同口径）。 */
    ...(req.seed === undefined ? {} : { seed: req.seed }),
  };
}

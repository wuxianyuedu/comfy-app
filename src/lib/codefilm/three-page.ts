/** Three.js 渲染页壳（纯逻辑，可测）：把 RenderPlan 注入 HTML。
 *
 *  页面里的 JS 由服务端 bundle 后内联（见 render-three.ts），只从
 *  `window.__CODEFILM_PLAN__` 读 JSON 数据；这里只负责生成「数据脚本 + 挂载点」，
 *  不拼用户代码、不发网络请求（CSP 也禁掉外链）。 */
import type { RenderPlan } from "./render-plan";

/** 生成注入 RenderPlan 的 HTML 页壳；`__BUNDLED_SCRIPT__` 由调用方替换为 bundle 后的 JS。 */
export function buildThreePage(plan: RenderPlan, bundledScript: string): string {
  const data = JSON.stringify(plan).replaceAll("<", String.raw`\u003c`);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src data: blob:">
<title>codefilm render</title>
</head>
<body>
<script>window.__CODEFILM_PLAN__ = ${data};</script>
<script>${bundledScript}</script>
</body>
</html>`;
}

/** 渲染帧号列表：从 0 到 totalFrames-1，按采样步长抽帧（成本闸）。 */
export function sampleFrames(plan: RenderPlan, step: number): Array<number> {
  const stride = Math.max(1, Math.floor(step));
  const frames: Array<number> = [];
  for (let frame = 0; frame < plan.totalFrames; frame += stride) {
    frames.push(frame);
  }
  return frames;
}

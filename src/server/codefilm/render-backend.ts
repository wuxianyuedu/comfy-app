/** 渲染后端接口（P3）：合同 → RenderPlan 的编译出口。
 *
 *  当前只有纯逻辑实现（compileRenderPlan）。真 WebGL 渲染 worker 是后续第二阶段：
 *  它必须消费 RenderPlan、在白名单沙箱里跑、走 `artifactDiskPath()` 落帧、由 ffmpeg
 *  合成，且**不执行合同里的任意代码**——合同是声明式数据，不是脚本。
 *
 *  这一层刻意只暴露编译，不做任何 IO，故可在无浏览器 / 无 ffmpeg 的环境验证。 */
import "server-only";

import { compileRenderPlan, type RenderPlan } from "~/lib/codefilm/render-plan";
import type { CodeFilmContract } from "~/lib/codefilm/contract-schema";

export type RenderBackend = {
  /** 合同编译成渲染计划。 */
  compile: (contract: CodeFilmContract) => RenderPlan;
};

/** 默认后端：纯逻辑编译，不含 IO；Three.js 实现后续挂在这里。 */
export const planOnlyBackend: RenderBackend = {
  compile: compileRenderPlan,
};

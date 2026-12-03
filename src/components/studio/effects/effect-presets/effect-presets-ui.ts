import { defineEffect } from "../effect-preset-model";

export const EFFECT_PRESETS_UI = [
  defineEffect({
    category: "ui",
    description: "按钮按下回弹，圆环快速收缩再展开",
    id: "button-press",
    name: "按钮按压",
    prompt:
      "UI button press feedback, circular ripple contracting then expanding, crisp compact motion, soft glow",
    tags: ["按钮", "按压", "ui"],
  }),
  defineEffect({
    category: "ui",
    description: "悬停高亮，边缘光晕轻微呼吸",
    id: "hover-glow",
    name: "悬停辉光",
    prompt:
      "UI hover glow, soft edge light breathing gently, subtle scale pulse, clean interface feedback",
    tags: ["悬停", "辉光", "ui"],
  }),
  defineEffect({
    category: "ui",
    description: "加载指示器旋转，弧形光带循环",
    id: "loading-spinner",
    name: "加载旋转",
    prompt:
      "UI loading spinner, rotating arc of light, smooth seamless loop, minimal clean feedback",
    tags: ["加载", "旋转", "ui"],
  }),
  defineEffect({
    category: "ui",
    description: "成功勾选弹出，绿色圆环与粒子",
    id: "success-check",
    name: "成功勾选",
    prompt:
      "UI success check, green circular ring popping, small particle burst, clear positive feedback",
    tags: ["成功", "勾选", "ui"],
  }),
  defineEffect({
    category: "ui",
    description: "错误提示抖动，红色叉号与警示环",
    id: "error-cross",
    name: "错误提示",
    prompt:
      "UI error cross, red warning ring, short horizontal shake feeling, clear negative feedback",
    tags: ["错误", "警示", "ui"],
  }),
  defineEffect({
    category: "ui",
    description: "通知滑入，边缘光带与轻微回弹",
    id: "notification-slide",
    name: "通知滑入",
    metadata: { lifecycle: "transition", loop: false, motion: "flow", particles: "light" },
    prompt:
      "UI notification sliding in, soft edge light trail, gentle overshoot, compact toast feedback",
    tags: ["通知", "滑入", "ui"],
  }),
  defineEffect({
    category: "ui",
    description: "切换开关滑动，圆点带光晕",
    id: "toggle-slide",
    name: "开关切换",
    metadata: { lifecycle: "transition", loop: false, motion: "flow", particles: "light" },
    prompt:
      "UI toggle switch sliding, glowing knob, smooth compact motion, clean state change feedback",
    tags: ["开关", "切换", "ui"],
  }),
  defineEffect({
    category: "ui",
    description: "进度条填充，前端光点脉冲",
    id: "progress-fill",
    name: "进度填充",
    metadata: { lifecycle: "active", loop: true, motion: "flow", particles: "light" },
    prompt:
      "UI progress bar filling, bright leading light dot, soft pulse at the edge, continuous feedback",
    tags: ["进度", "填充", "ui"],
  }),
  defineEffect({
    category: "ui",
    description: "标签弹出，缩放回弹与星形闪光",
    id: "badge-pop",
    name: "徽标弹出",
    metadata: { lifecycle: "impact", loop: false, motion: "pulse", particles: "light" },
    prompt: "UI badge popping in, small scale bounce, star sparkle, compact notification feedback",
    tags: ["徽标", "弹出", "ui"],
  }),
  defineEffect({
    category: "ui",
    description: "扫描光带掠过卡片，形成未来感",
    id: "scan-sweep",
    name: "扫描光带",
    metadata: { lifecycle: "loop", loop: true, motion: "flow", particles: "light" },
    prompt:
      "UI scan sweep, thin light band moving across a card, subtle grid highlight, futuristic continuous feedback",
    tags: ["扫描", "光带", "ui"],
  }),
  defineEffect({
    category: "ui",
    description: "拖拽放置，目标区域出现吸附光环",
    id: "drop-snap",
    name: "拖拽吸附",
    metadata: { lifecycle: "impact", loop: false, motion: "pulse", particles: "light" },
    prompt:
      "UI drag drop snap, target ring lighting up, small magnetic pulse, precise placement feedback",
    tags: ["拖拽", "吸附", "ui"],
  }),
  defineEffect({
    category: "ui",
    description: "数字滚动增长，金色粒子沿轨迹跳动",
    id: "counter-tick",
    name: "数字跳动",
    metadata: { lifecycle: "active", loop: false, motion: "rise", particles: "light" },
    prompt:
      "UI counter tick, golden digits implied by rising light particles, quick stepped motion, reward feedback",
    tags: ["数字", "跳动", "ui"],
  }),
];

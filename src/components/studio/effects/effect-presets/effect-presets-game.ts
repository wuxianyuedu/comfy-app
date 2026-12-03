import { defineEffect } from "../effect-preset-model";

export const EFFECT_PRESETS_GAME = [
  defineEffect({
    category: "game",
    description: "升级光环从脚下升起，金色粒子上冲",
    id: "level-up",
    name: "升级",
    prompt:
      "level up effect, golden ring rising from ground, upward particles, bright flash, game UI VFX",
    tags: ["升级", "反馈", "game"],
  }),
  defineEffect({
    category: "game",
    description: "拾取闪光，物品周围短促星芒",
    id: "item-pickup",
    name: "拾取",
    prompt:
      "item pickup sparkle, short star burst around object, warm glow, small particles, game feedback",
    tags: ["拾取", "闪光", "game"],
  }),
  defineEffect({
    category: "game",
    description: "冷却扇形扫过，边缘高亮并逐渐消退",
    id: "cooldown-sweep",
    name: "技能冷却",
    prompt:
      "cooldown sweep, radial sector wipe, bright edge, dark cooldown overlay, game HUD effect",
    tags: ["冷却", "HUD", "game"],
  }),
  defineEffect({
    category: "game",
    description: "命中标记：短促十字星与数字弹出位",
    id: "hit-marker",
    name: "命中标记",
    prompt: "hit marker, four short diagonal strokes, bright center flash, compact game feedback",
    tags: ["命中", "标记", "game"],
  }),
  defineEffect({
    category: "game",
    description: "暴击爆发，红金色星芒与强烈冲击",
    id: "critical-hit",
    name: "暴击",
    prompt:
      "critical hit burst, red gold star flash, sharp radiating spikes, strong impact, game damage feedback",
    tags: ["暴击", "伤害", "game"],
  }),
  defineEffect({
    category: "game",
    description: "增益光环环绕，向上箭头与柔和光点",
    id: "buff-aura",
    name: "增益光环",
    prompt:
      "buff aura, rotating soft light ring, upward arrows, green gold particles, support feedback",
    tags: ["增益", "光环", "game"],
  }),
  defineEffect({
    category: "game",
    description: "减益光环下沉，紫黑色颗粒向下滴落",
    id: "debuff-aura",
    name: "减益光环",
    metadata: { lifecycle: "active", motion: "fall", particles: "smoke" },
    prompt:
      "debuff aura, dark purple ring sinking downward, heavy smoke particles, warning glow, negative status feedback",
    tags: ["减益", "暗影", "game"],
  }),
  defineEffect({
    category: "game",
    description: "任务完成勾选弹出，绿色光环与纸屑",
    id: "quest-complete",
    name: "任务完成",
    metadata: { lifecycle: "impact", motion: "rise", particles: "debris" },
    prompt:
      "quest complete burst, green check mark implied by radial lines, golden confetti, success feedback, game UI celebration",
    tags: ["任务", "完成", "game"],
  }),
  defineEffect({
    category: "game",
    description: "经验条增长，金色粒子沿横线飞入",
    id: "xp-gain",
    name: "经验获取",
    metadata: { lifecycle: "active", motion: "flow", particles: "light" },
    prompt:
      "experience gain effect, golden particles flowing into a horizontal bar, bright fill sensation, reward feedback",
    tags: ["经验", "奖励", "game"],
  }),
  defineEffect({
    category: "game",
    description: "复活法阵展开，白光柱与绿色恢复点",
    id: "respawn",
    name: "复活",
    metadata: { lifecycle: "active", motion: "rise", particles: "light" },
    prompt:
      "respawn effect, white light pillar, green recovery motes, circular rune on ground, revival feedback",
    tags: ["复活", "恢复", "game"],
  }),
  defineEffect({
    category: "game",
    description: "传送消失与出现，粒子向内收缩再展开",
    id: "teleport",
    name: "传送",
    metadata: { lifecycle: "transition", motion: "expand", particles: "light" },
    prompt:
      "teleport effect, particles collapsing inward then bursting outward, cyan violet streaks, spatial transition feedback",
    tags: ["传送", "闪烁", "game"],
  }),
  defineEffect({
    category: "game",
    description: "技能就绪提示，环形能量快速充能并点亮",
    id: "skill-ready",
    name: "技能就绪",
    metadata: { lifecycle: "anticipation", motion: "spin", particles: "light" },
    prompt:
      "skill ready notification, energy ring filling quickly, bright final flash, compact UI feedback, game VFX",
    tags: ["技能", "就绪", "game"],
  }),
];

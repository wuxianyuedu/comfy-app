/**
 * 逐界面设计审计 · 渲染态层 —— **状态表**（ISSUE #6168）。
 *
 * 把「这一跑要探哪些状态」从主入口拆出来：主题态（第一态做全套）+ 两个可选媒体档
 * （只做各自的读数）。纯函数，便于单测「旗标解析出来了、但没接到 context 上」这一类失效。
 *
 * 单独成文件的理由：`screen-render.mjs` 已接近基础设施层的 900 行硬闸（§12.6 R5）。
 *
 * ⚠️ 本文件是 `.mjs`（纯 JS 解析）—— **不能写 `export type`**，类型走 JSDoc 注解。
 */

/**
 * 这一跑要探的状态：主题态（第一态做全套）+ 两个可选媒体档（只做各自的读数）。
 *
 * @param {{ forcedColors: boolean, reducedMotion: boolean, theme: string }} args
 * @returns {Array<{ forcedColors: boolean, full: boolean, label: string, reducedMotion: boolean, theme: string }>}
 */
export function buildStates(args) {
  const themes = args.theme === "both" ? ["dark", "light"] : [args.theme];
  const extraTheme = themes[0] ?? "dark";
  const states = themes.map((theme, index) => ({
    forcedColors: false,
    full: index === 0,
    label: theme,
    reducedMotion: false,
    theme,
  }));
  if (args.forcedColors) {
    states.push({
      forcedColors: true,
      full: false,
      label: "forced-colors",
      reducedMotion: false,
      theme: extraTheme,
    });
  }
  if (args.reducedMotion) {
    states.push({
      forcedColors: false,
      full: false,
      label: "reduced-motion",
      reducedMotion: true,
      theme: extraTheme,
    });
  }
  return states;
}

/**
 * 逐界面设计审计 · 渲染态层 —— **媒体档页内探针**（ISSUE #6168）。
 *
 * 两件只有运行时才看得出来、静态层读不到的事：
 *
 * · **Windows 高对比度**（`forced-colors: active`）：系统会把作者写的颜色统一映射成
 *   Canvas / CanvasText / ButtonFace 一类系统色。若图标前景与所在底色映射成同一个颜色，
 *   图标就看不见了 —— 静态层只看得到类名，看不出这个结果。
 * · **减少动效**（`prefers-reduced-motion: reduce`）：用户要求减少动效之后，页面里
 *   还有没有动画在跑、还有多少元素声明了非零的 transition / animation 时长。
 *
 * ## 页内探针必须自包含
 *
 * 这两个函数会被 `page.evaluate` 序列化进浏览器执行，所以**每个都必须自己带齐**
 * 用到的小工具（读页内助手、颜色归一、找有效底色、解析时长）—— 引用本模块作用域里的
 * 名字会在页面里抛 `ReferenceError`，而 Node 侧一点事没有（与
 * `screen-render-probes.mjs` 同一条边界）。
 *
 * ## 候选不是判决
 *
 * 与静态层同一条边界（规范 03 §3.16.4）：命中的是「这一处值得人看一眼」。
 * 判级与取舍归人 / agent，提单前逐条读代码与截图确认。
 *
 * ⚠️ 本文件是 `.mjs`（纯 JS 解析）—— **不能写 `export type`**，类型走 JSDoc 注解。
 */

/**
 * 页内：高对比度档的可见性读数（ISSUE #6168）。
 *
 * 读三样：
 * ① 图标（`svg`）总数与「前景色 = 有效底色」的处数 —— 那几处在 forced-colors 下不可辨；
 * ② 文字元素里「文字色 = 有效底色」的处数；
 * ③ 纯色块（有背景色、无边框、子树里没有文字）的处数 —— 系统色覆盖后它可能只剩底色。
 *
 * @returns {null | {
 *   media: boolean,
 *   icons: number,
 *   indistinguishable: Array<{ background: string, foreground: string, name: string, path: string, region: string, tag: string }>,
 *   text: Array<{ background: string, foreground: string, path: string, region: string, text: string }>,
 *   colorOnlyBlocks: Array<{ background: string, name: string, path: string, region: string }>
 * }}
 */
export function probeForcedColors() {
  /**
   * 取页内助手；守卫只能写在函数体里（序列化之后模块作用域不存在）。
   * @param {unknown} value
   */
  const hasRuntime = (value) =>
    typeof value === "object" &&
    value !== null &&
    "regionOf" in value &&
    typeof value.regionOf === "function" &&
    "pathOf" in value &&
    typeof value.pathOf === "function" &&
    "nameOf" in value &&
    typeof value.nameOf === "function" &&
    "isVisible" in value &&
    typeof value.isVisible === "function";
  const api = Reflect.get(window, "__designAudit");
  if (!hasRuntime(api)) {
    return null;
  }
  /* 图标 / 文字常自带 `aria-hidden="true"`（装饰件），而 `regionOf` 会把「自己带 aria-hidden」
   * 判成 excluded。视觉可见性读数要看的是**它所在的区域**，所以按父元素判归属；
   * 祖先里的 aria-hidden（切走的页签、关闭的浮层）仍然会被 regionOf 判出来。 */
  /** @param {Element} el */
  const regionOf = (el) => api.regionOf(el.parentElement ?? el);
  /** @param {string} value */
  const normalize = (value) =>
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    String(value ?? "")
      .replaceAll(/\s+/gu, "")
      .toLowerCase();
  /** @param {Element} el */
  const backgroundOf = (el) => {
    for (
      let node = /** @type {Element | null} */ (el);
      node?.nodeType === 1;
      node = node.parentElement
    ) {
      const color = normalize(window.getComputedStyle(node).backgroundColor);
      if (color && color !== "transparent" && color !== "rgba(0,0,0,0)") {
        return color;
      }
    }
    return normalize(window.getComputedStyle(document.documentElement).backgroundColor);
  };
  /** @param {Element} el */
  const foregroundOf = (el) => {
    const style = window.getComputedStyle(el);
    for (const value of [style.fill, style.stroke]) {
      const color = normalize(value);
      if (color && color !== "none" && color !== "currentcolor") {
        return color;
      }
    }
    return normalize(style.color);
  };
  const media =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(forced-colors: active)").matches
      : false;
  /** @type {NonNullable<ReturnType<typeof probeForcedColors>>} */
  const out = {
    colorOnlyBlocks: [],
    icons: 0,
    indistinguishable: [],
    media,
    text: [],
  };
  const seen = new Set();
  /* ① 图标：每个可见 svg 算一处；前景与有效底色相同即「不可辨」。 */
  for (const el of document.querySelectorAll("svg")) {
    if (seen.has(el) || regionOf(el) === "excluded" || !api.isVisible(el)) {
      continue;
    }
    seen.add(el);
    out.icons += 1;
    const foreground = foregroundOf(el);
    const background = backgroundOf(el);
    if (foreground === background) {
      out.indistinguishable.push({
        background,
        foreground,
        name: api.nameOf(el) || "图标",
        path: api.pathOf(el),
        region: regionOf(el),
        tag: "svg",
      });
    }
  }
  /* ② 文字：直接承载文本的元素；svg 里的 `<title>` 不算界面文字。 */
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if ((node.nodeValue ?? "").trim() === "") {
      continue;
    }
    const el = node.parentElement;
    if (!el || seen.has(el) || el.closest("svg") || regionOf(el) === "excluded") {
      continue;
    }
    if (!api.isVisible(el)) {
      continue;
    }
    seen.add(el);
    const foreground = normalize(window.getComputedStyle(el).color);
    const background = backgroundOf(el);
    if (foreground === background) {
      out.text.push({
        background,
        foreground,
        path: api.pathOf(el),
        region: regionOf(el),
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        text: (el.textContent ?? "").replaceAll(/\s+/gu, " ").trim().slice(0, 60),
      });
    }
  }
  /* ③ 纯色块：有背景色、没有边框、**是叶子**（子树里没有任何元素或文字）。 */
  for (const el of document.querySelectorAll("body *")) {
    if (seen.has(el) || regionOf(el) === "excluded" || !api.isVisible(el)) {
      continue;
    }
    if (el.children.length > 0) {
      continue;
    }
    const style = window.getComputedStyle(el);
    const background = normalize(style.backgroundColor);
    if (!background || background === "transparent" || background === "rgba(0,0,0,0)") {
      continue;
    }
    const bordered =
      (Number.parseFloat(style.borderTopWidth) || 0) > 0 ||
      (Number.parseFloat(style.borderRightWidth) || 0) > 0 ||
      (Number.parseFloat(style.borderBottomWidth) || 0) > 0 ||
      (Number.parseFloat(style.borderLeftWidth) || 0) > 0;
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    if (bordered || (el.textContent ?? "").trim() !== "") {
      continue;
    }
    out.colorOnlyBlocks.push({
      background,
      name: api.nameOf(el),
      path: api.pathOf(el),
      region: regionOf(el),
    });
  }
  return out;
}

/**
 * 页内：减少动效档的读数（ISSUE #6168）。
 *
 * 读两样：
 * ① **此刻真在跑**的动画 / 过渡（`document.getAnimations()` 里 `playState=running`）；
 * ② 可见元素上**声明了非零时长**的 transition / animation —— 静态契约的运行时对账。
 *
 * @returns {null | {
 *   media: boolean,
 *   running: Array<{ duration: number, infinite: boolean, kind: string, name: string, path: string, region: string }>,
 *   declared: Array<{ duration: number, kind: string, path: string, property: string, region: string }>
 * }}
 */
export function probeReducedMotion() {
  /**
   * 取页内助手；守卫只能写在函数体里（序列化之后模块作用域不存在）。
   * @param {unknown} value
   */
  const hasRuntime = (value) =>
    typeof value === "object" &&
    value !== null &&
    "regionOf" in value &&
    typeof value.regionOf === "function" &&
    "pathOf" in value &&
    typeof value.pathOf === "function" &&
    "isVisible" in value &&
    typeof value.isVisible === "function";
  const api = Reflect.get(window, "__designAudit");
  if (!hasRuntime(api)) {
    return null;
  }
  /* 同高对比度档：动画目标可能自带 aria-hidden（装饰性 spinner），按父元素判归属。 */
  /** @param {Element} el */
  const regionOf = (el) => api.regionOf(el.parentElement ?? el);
  /** @param {string} raw */
  const maxDurationMs = (raw) => {
    let max = 0;
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    for (const part of String(raw ?? "").split(",")) {
      const text = part.trim();
      const value = Number.parseFloat(text);
      if (!Number.isFinite(value)) {
        continue;
      }
      const ms = text.endsWith("ms") ? value : value * 1000;
      if (ms > max) {
        max = ms;
      }
    }
    return max;
  };
  const media =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false;
  /** @type {NonNullable<ReturnType<typeof probeReducedMotion>>} */
  const out = { declared: [], media, running: [] };
  /* ① 正在跑的动画。`getAnimations` 取不到时这一格留空（不冒充「没有动画」）。 */
  const animations = typeof document.getAnimations === "function" ? document.getAnimations() : [];
  for (const animation of animations) {
    if (animation.playState !== "running") {
      continue;
    }
    const target = Reflect.get(animation.effect ?? {}, "target");
    if (!(target instanceof Element)) {
      continue;
    }
    if (regionOf(target) === "excluded" || !api.isVisible(target)) {
      continue;
    }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    const timing = animation.effect?.getTiming?.();
    const rawDuration = timing?.duration;
    const duration =
      typeof rawDuration === "number" && Number.isFinite(rawDuration) ? rawDuration : 0;
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const kind = String(animation.constructor?.name ?? "Animation");
    const name = String(
      Reflect.get(animation, "animationName") ??
        Reflect.get(animation, "transitionProperty") ??
        Reflect.get(animation, "id") ??
        "(未命名)",
    );
    out.running.push({
      duration,
      infinite: timing?.iterations === Number.POSITIVE_INFINITY,
      kind,
      name,
      path: api.pathOf(target),
      region: regionOf(target),
    });
  }
  /* ② 非零时长声明：CSS 契约在运行时的那一半。 */
  const seen = new Set();
  for (const el of document.querySelectorAll("body *")) {
    if (seen.has(el) || regionOf(el) === "excluded" || !api.isVisible(el)) {
      continue;
    }
    seen.add(el);
    const style = window.getComputedStyle(el);
    const transitionMs = maxDurationMs(style.transitionDuration);
    if (transitionMs > 0 && style.transitionProperty !== "none") {
      out.declared.push({
        duration: transitionMs,
        kind: "transition",
        path: api.pathOf(el),
        property: style.transitionProperty,
        region: regionOf(el),
      });
    }
    const animationMs = maxDurationMs(style.animationDuration);
    if (animationMs > 0 && style.animationName !== "none") {
      out.declared.push({
        duration: animationMs,
        kind: "animation",
        path: api.pathOf(el),
        property: style.animationName,
        region: regionOf(el),
      });
    }
  }
  return out;
}

export { installDomRuntime } from "./screen-render-probes-parts.mjs";

/**
 * 逐界面设计审计 · 渲染态层 —— **页内探针与派生函数**（ISSUE #6134）。
 *
 * ## 它是什么
 *
 * 静态层（`scripts/gates/screen-audit.cjs`）读的是源码文本；本文件补的是「真浏览器里量出来的那一半」：
 * 真焦点环（逐个 Tab 走过去、比对聚焦前后的计算样式）、真截断（`scrollWidth > clientWidth`）、
 * 实测命中区、页面级横向溢出、真实渲染出的字号统计。入口与编排在 `screen-render.mjs`。
 *
 * ## 两类函数，两种运行处
 *
 * · **页内探针**（`installDomRuntime` / `censusDom` / `listFocusables` / `readActive` / `blurCompare` /
 *   `freezeTransitions`）—— 被 `page.evaluate` 序列化进浏览器执行，所以**每个都必须自包含**：
 *   只依赖全局 `document` / `window` / `getComputedStyle`，以及先前由 `installDomRuntime` 装到
 *   `window.__designAudit` 上的助手；不许引用本模块的其它导出（序列化之后那边不存在）。
 * · **派生函数**（`derive*` / `judgeFocus` / `focusKindOf` / `parseContrast`）—— 在另一个文件
 *   `screen-render-derive.mjs`：在 Node 里跑，输入是页内探针与 axe 的 JSON 输出，纯函数、不碰 DOM。
 *
 * ## 候选不是判决
 *
 * 与静态层同一条边界（规范 03 §3.16.4）：这里出的每一项都是「这一处值得人看一眼」。
 * 判级与取舍仍归人 / agent，提单前逐条确认。
 *
 * ⚠️ 本文件是 `.mjs`（纯 JS 解析）—— **不能写 `export type`**，类型走 JSDoc 注解。
 */

/** 页内助手挂在全局的名字（页内探针之间唯一的共用面）。 */
export const PAGE_RUNTIME_KEY = "__designAudit";

/** 命中区底线（CSS px）：WCAG 2.5.8，规范 03 §3.16.2 触控目标那一条的桌面端口径。 */
export const MIN_TARGET_PX = 24;

/**
 * 页内助手（`installDomRuntime` 装到 `window.__designAudit` 上的那一份）的形状。
 *
 * 装的那一边按它钉；每条页内函数取助手时**各写一份类型守卫** —— 页内函数序列化进浏览器之后
 * 模块作用域不存在，守卫没法共用，所以每份守卫只查 `regionOf` 在不在，形状以这里为准。
 *
 * @typedef {object} PageRuntime
 * @property {string} interactiveSelector
 * @property {(el: Element) => { h: number, w: number, x: number, y: number }} rectOf
 * @property {(el: Element) => string} nameOf
 * @property {(el: Element) => string} overflowXOf
 * @property {(el: Element) => string} keyOf
 * @property {(el: Element) => string} pathOf
 * @property {(el: Element) => "excluded" | "overlay" | "shell" | "view"} regionOf
 * @property {(el: Element) => boolean} isVisible
 * @property {(el: Element) => string} signatureOf
 * @property {() => Array<HTMLElement | SVGElement>} tabbableSites
 * @property {() => FocusStep | null} describeFocused
 * @property {(el: Element) => InteractiveReading} describeInteractive
 * @property {(el: Element) => TextReading} describeText
 */

/**
 * 页内助手那一边的类型：页内探针序列化进浏览器后没有类型可言，
 * 这里只把 Node 侧派生函数**真正会读**的那几个字段写成形状，交给 `checkJs`。
 *
 * @typedef {object} InteractiveReading
 * @property {number} h
 * @property {string} key
 * @property {string} name
 * @property {string} path
 * @property {string} region
 * @property {string} role
 * @property {string} tag
 * @property {number} w
 * @property {number} x 视口内左上角（焦点环候选的聚焦态截图要按它裁）
 * @property {number} y
 */

/**
 * @typedef {object} TextReading
 * @property {number} ch
 * @property {string} color
 * @property {number} cw
 * @property {boolean} ellipsis
 * @property {string} fontFamily
 * @property {string} fontSize
 * @property {string} fontWeight
 * @property {number} h
 * @property {string} lineClamp
 * @property {string} overflowX
 * @property {string} path
 * @property {string} region
 * @property {number} sh
 * @property {number} sw
 * @property {string} tag
 * @property {string} text
 * @property {number} w
 * @property {boolean} way
 */

/**
 * 走 Tab 时一步的读数（`readActive` / `focusFirst` / `focusAfterFrames` 的返回形状）。
 *
 * @typedef {InteractiveReading & { focusVisible: boolean | null, inFrame: boolean, sig: string }} FocusStep
 */

/**
 * @typedef {object} Census
 * @property {InteractiveReading[]} interactive
 * @property {{ cw: number, sw: number }} page
 * @property {Array<{ cw: number, path: string, region: string, sw: number }>} scrollers
 * @property {TextReading[]} text
 * @property {BoxReading[]} boxes 可见盒子的 rect 集合（间距聚类 / 对齐读数用）
 */

/**
 * 一个可见盒子的几何读数（ISSUE #6166）。
 *
 * `parent` + `sibling` 用来还原 DOM 兄弟关系；`text` 标记它直接承载文字（基线读数用）。
 *
 * @typedef {object} BoxReading
 * @property {number} h
 * @property {string} parent 父元素路径（根为 ""）
 * @property {string} path
 * @property {string} region
 * @property {number} sibling 在父元素 children 里的下标（DOM 顺序）
 * @property {string} tag
 * @property {boolean} text 是否有直接非空文本子节点
 * @property {number} w
 * @property {number} x
 * @property {number} y
 */

/**
 * 页内普查：所有可见文字元素 + 所有可见可交互元素 + 真正在横向滚动的容器 + 页面级宽度。
 *
 * @returns {Census | null}
 */
export function censusDom() {
  /**
   * 取页内助手；守卫只能写在函数体里 —— 页内函数序列化进浏览器之后模块作用域不存在。
   * 只查得到 `regionOf`：其余成员的形状以 `PageRuntime` 为准（装的那一边按它钉）。
   * @param {unknown} value
   * @returns {value is PageRuntime}
   */
  const hasRuntime = (value) =>
    typeof value === "object" &&
    value !== null &&
    "regionOf" in value &&
    typeof value.regionOf === "function";
  const api = Reflect.get(window, "__designAudit");
  if (!hasRuntime(api)) {
    return null;
  }
  const root = document.documentElement;
  /** @type {Census} */
  const out = {
    boxes: [],
    interactive: [],
    page: { cw: root.clientWidth, sw: root.scrollWidth },
    scrollers: [],
    text: [],
  };
  const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if ((node.nodeValue ?? "").trim() === "") {
      continue;
    }
    const el = node.parentElement;
    if (!el || seen.has(el) || /^(?:SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/i.test(el.tagName)) {
      continue;
    }
    seen.add(el);
    if (api.regionOf(el) === "excluded" || !api.isVisible(el)) {
      continue;
    }
    out.text.push(api.describeText(el));
  }
  for (const el of document.querySelectorAll(api.interactiveSelector)) {
    if (api.regionOf(el) === "excluded" || !api.isVisible(el)) {
      continue;
    }
    out.interactive.push(api.describeInteractive(el));
  }
  for (const el of document.querySelectorAll("*")) {
    if (el.clientWidth <= 0 || el.scrollWidth <= el.clientWidth + 1) {
      continue;
    }
    if (api.regionOf(el) === "excluded" || !api.isVisible(el)) {
      continue;
    }
    const overflowX = api.overflowXOf(el);
    if (overflowX !== "auto" && overflowX !== "scroll") {
      continue;
    }
    out.scrollers.push({
      cw: el.clientWidth,
      path: api.pathOf(el),
      region: api.regionOf(el),
      sw: el.scrollWidth,
    });
    if (out.scrollers.length >= 12) {
      break;
    }
  }
  /* 可见盒子的 rect 集合（ISSUE #6166）：间距聚类与同排对齐的输入。
   * 跳过 SVG 绘制面（图标内部没有「块与块」的语义）；上限 5000 防超大页面拖死读数。 */
  const paintTags = new Set([
    "circle",
    "clippath",
    "defs",
    "ellipse",
    "filter",
    "g",
    "line",
    "lineargradient",
    "mask",
    "path",
    "polygon",
    "polyline",
    "radialgradient",
    "rect",
    "stop",
    "svg",
    "use",
  ]);
  for (const el of document.querySelectorAll("*")) {
    if (out.boxes.length >= 5000) {
      break;
    }
    if (paintTags.has(el.tagName.toLowerCase())) {
      continue;
    }
    if (api.regionOf(el) === "excluded") {
      continue;
    }
    const rect = api.rectOf(el);
    if (rect.w < 1 || rect.h < 1 || !api.isVisible(el)) {
      continue;
    }
    let directText = false;
    for (const child of el.childNodes) {
      if (child.nodeType === Node.TEXT_NODE && (child.nodeValue ?? "").trim() !== "") {
        directText = true;
        break;
      }
    }
    const parent = el.parentElement;
    out.boxes.push({
      h: rect.h,
      parent: parent ? api.pathOf(parent) : "",
      path: api.pathOf(el),
      region: api.regionOf(el),
      sibling: parent ? [...parent.children].indexOf(el) : 0,
      tag: el.tagName.toLowerCase(),
      text: directText,
      w: rect.w,
      x: rect.x,
      y: rect.y,
    });
  }
  return out;
}

/**
 * 页内：Tab 序列里的全部站点 + 各自**未聚焦时**的签名（在走 Tab 之前先拍一张底）。
 *
 * 先拍底、而不是走到一处再 blur 一次：blur 会触发页面自己的 onBlur（校验、收起菜单），
 * 读数工具不该在别人的表单上留痕。
 *
 * @returns {Array<{ key: string, path: string, sig: string }>}
 */
export function listFocusables() {
  /**
   * 取页内助手；守卫只能写在函数体里 —— 页内函数序列化进浏览器之后模块作用域不存在。
   * 只查得到 `regionOf`：其余成员的形状以 `PageRuntime` 为准（装的那一边按它钉）。
   * @param {unknown} value
   * @returns {value is PageRuntime}
   */
  const hasRuntime = (value) =>
    typeof value === "object" &&
    value !== null &&
    "regionOf" in value &&
    typeof value.regionOf === "function";
  const api = Reflect.get(window, "__designAudit");
  if (!hasRuntime(api)) {
    return [];
  }
  return api.tabbableSites().map((el) => ({
    key: api.keyOf(el),
    path: api.pathOf(el),
    sig: api.signatureOf(el),
  }));
}

/**
 * 页内：读当前焦点在哪、长相如何。焦点不在页内（落回 body）时返回 null。
 *
 * @returns {FocusStep | null}
 */
export function readActive() {
  /**
   * 取页内助手；守卫只能写在函数体里 —— 页内函数序列化进浏览器之后模块作用域不存在。
   * 只查得到 `regionOf`：其余成员的形状以 `PageRuntime` 为准（装的那一边按它钉）。
   * @param {unknown} value
   * @returns {value is PageRuntime}
   */
  const hasRuntime = (value) =>
    typeof value === "object" &&
    value !== null &&
    "regionOf" in value &&
    typeof value.regionOf === "function";
  const api = Reflect.get(window, "__designAudit");
  return hasRuntime(api) ? api.describeFocused() : null;
}

/**
 * 页内：把焦点放到 Tab 序列的**第一个**站点上（并读它）。
 *
 * 为什么不靠「blur 之后按 Tab 会从文档头开始」：顺序焦点的起点跟着最近一次点击 / 选区走，
 * 从中间起步会漏掉起点之前的那些站点。直接落到第一个站点，之后一路 Tab 到底。
 *
 * @returns {FocusStep | null}
 */
export function focusFirst() {
  /**
   * 取页内助手；守卫只能写在函数体里 —— 页内函数序列化进浏览器之后模块作用域不存在。
   * 只查得到 `regionOf`：其余成员的形状以 `PageRuntime` 为准（装的那一边按它钉）。
   * @param {unknown} value
   * @returns {value is PageRuntime}
   */
  const hasRuntime = (value) =>
    typeof value === "object" &&
    value !== null &&
    "regionOf" in value &&
    typeof value.regionOf === "function";
  const api = Reflect.get(window, "__designAudit");
  const first = hasRuntime(api) ? api.tabbableSites()[0] : undefined;
  if (!first) {
    return null;
  }
  first.focus({ focusVisible: true });
  return hasRuntime(api) ? api.describeFocused() : null;
}

/**
 * 页内：焦点落进内嵌页之后，跳到**最后一个内嵌页之后**的下一个站点（并读它）。
 *
 * 焦点在 iframe 里时 Tab 全打在内嵌文档上，外层文档读不到；本工具只读外层文档，
 * 所以不往里走，直接接到它后面的站点。后面没有站点 ⇒ 返回 null（这一屏走完了）。
 *
 * @returns {null | FocusStep}
 */
export function focusAfterFrames() {
  /**
   * 取页内助手；守卫只能写在函数体里 —— 页内函数序列化进浏览器之后模块作用域不存在。
   * 只查得到 `regionOf`：其余成员的形状以 `PageRuntime` 为准（装的那一边按它钉）。
   * @param {unknown} value
   * @returns {value is PageRuntime}
   */
  const hasRuntime = (value) =>
    typeof value === "object" &&
    value !== null &&
    "regionOf" in value &&
    typeof value.regionOf === "function";
  const api = Reflect.get(window, "__designAudit");
  const sites = hasRuntime(api) ? api.tabbableSites() : [];
  const lastFrame = sites.reduce((index, el, i) => (el.tagName === "IFRAME" ? i : index), -1);
  const next = sites.slice(lastFrame + 1).find((el) => el.tagName !== "IFRAME");
  if (!next) {
    releaseFocus();
    return null;
  }
  next.focus({ focusVisible: true });
  return hasRuntime(api) ? api.describeFocused() : null;
}

/**
 * 页内：对**当前**焦点做一次「聚焦 → blur → 再聚焦」的三连拍。
 *
 * 只用在走 Tab 途中才变得可聚焦的元素上（底片里没有它）；三连拍里 `focused` 与 `again`
 * 任一不等于 `blurred` 就说明焦点态有样式变化。
 *
 * @returns {null | { again: string, blurred: string, focused: string }}
 */
export function blurCompare() {
  /**
   * 取页内助手；守卫只能写在函数体里 —— 页内函数序列化进浏览器之后模块作用域不存在。
   * 只查得到 `regionOf`：其余成员的形状以 `PageRuntime` 为准（装的那一边按它钉）。
   * @param {unknown} value
   * @returns {value is PageRuntime}
   */
  const hasRuntime = (value) =>
    typeof value === "object" &&
    value !== null &&
    "regionOf" in value &&
    typeof value.regionOf === "function";
  const api = Reflect.get(window, "__designAudit");
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || el === document.body || !hasRuntime(api)) {
    return null;
  }
  const focused = api.signatureOf(el);
  el.blur();
  const blurred = api.signatureOf(el);
  el.focus({ focusVisible: true });
  const again = api.signatureOf(el);
  return { again, blurred, focused };
}

/**
 * 页内：按定位串取一批元素的读数（axe 命中的 target 是选择器串）。
 *
 * 取不到的那一条（选择器不合法 / 元素已经不在了 / 页内助手没装上）留 null，与入参一一对应。
 *
 * @param {string[]} targets
 * @returns {Array<InteractiveReading | null>}
 */
export function describeTargets(targets) {
  /**
   * 取页内助手；守卫只能写在函数体里 —— 页内函数序列化进浏览器之后模块作用域不存在。
   * 只查得到 `regionOf`：其余成员的形状以 `PageRuntime` 为准（装的那一边按它钉）。
   * @param {unknown} value
   * @returns {value is PageRuntime}
   */
  const hasRuntime = (value) =>
    typeof value === "object" &&
    value !== null &&
    "regionOf" in value &&
    typeof value.regionOf === "function";
  const api = Reflect.get(window, "__designAudit");
  return targets.map((target) => {
    try {
      const el = document.querySelector(target);
      return el && hasRuntime(api) ? api.describeInteractive(el) : null;
    } catch {
      return null;
    }
  });
}

/**
 * 页内：把焦点从当前元素上挪开（读完一屏，不把焦点留在别人的表单里）。
 *
 * @returns {boolean} 有没有 blur 掉什么
 */
export function releaseFocus() {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body) {
    return false;
  }
  active.blur();
  return true;
}

/**
 * 页内：走 Tab 期间关掉过渡与动画。
 *
 * 理由：计算样式在过渡的起点读到的还是旧值 —— `transition-colors` + `focus-visible:border-*`
 * 这种焦点环会在读数瞬间被当成「没有变化」。读最终态才公平。
 *
 * @param {boolean} install true = 装上；false = 摘掉
 * @returns {"installed" | "kept" | "removed" | "absent"}
 */
export function freezeTransitions(install) {
  const id = "design-audit-freeze";
  const existing = document.getElementById(id);
  if (!install) {
    if (existing) {
      existing.remove();
      return "removed";
    }
    return "absent";
  }
  if (existing) {
    return "kept";
  }
  const style = document.createElement("style");
  style.id = id;
  style.textContent =
    "*,*::before,*::after{transition:none!important;animation:none!important;scroll-behavior:auto!important}";
  document.head.append(style);
  return "installed";
}

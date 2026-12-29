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
 * 一个可见盒子的几何读数（相关记录）。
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
 * 页内助手的安装器 —— 装到 `window.__designAudit`，供后面几个页内探针复用。
 *
 * 每个助手都是自包含的闭包；页内探针之间**只**经这个对象共享，不另起第二份。
 *
 * @returns {string[]} 装上的助手名（排序后，便于断言）
 */
export function installDomRuntime() {
  /**
   * 页内助手。形状由 `PageRuntime` 钉住：每条页内函数取它时各写一份守卫，
   * 这里多一项少一项、签名对不上都会在类型检查上报错。
   * @type {PageRuntime}
   */
  const api = {
    // 与 axe `target-size` 作用的面对齐：能点、能切、能输入的都在这里。页内函数一律从
    // 运行时对象读它 —— 页内函数是自包含的，引用不到模块作用域里的常量。
    interactiveSelector: [
      "a[href]",
      "button",
      'input:not([type="hidden"])',
      "select",
      "textarea",
      "summary",
      "iframe",
      '[role="button"]',
      '[role="link"]',
      '[role="menuitem"]',
      '[role="menuitemcheckbox"]',
      '[role="menuitemradio"]',
      '[role="tab"]',
      '[role="option"]',
      '[role="checkbox"]',
      '[role="radio"]',
      '[role="switch"]',
      '[role="slider"]',
      '[role="spinbutton"]',
      '[role="combobox"]',
      '[role="textbox"]',
      '[role="treeitem"]',
      '[tabindex]:not([tabindex="-1"])',
    ].join(", "),

    /** @param {Element} el */
    rectOf: (el) => {
      const r = el.getBoundingClientRect();
      return {
        h: Math.round(r.height),
        w: Math.round(r.width),
        x: Math.round(r.x),
        y: Math.round(r.y),
      };
    },

    /**
     * 可访问名：aria-labelledby → aria-label → title → placeholder → 文本（都取前 48 字）。
     * @param {Element} el
     */
    nameOf: (el) => {
      const labelled = el.getAttribute("aria-labelledby");
      if (labelled) {
        const text = labelled
          .split(/\s+/)
          .map((/** @type {string} */ id) => document.getElementById(id)?.textContent ?? "")
          .join(" ");
        if (text.trim() !== "") {
          return text.replaceAll(/\s+/g, " ").trim().slice(0, 48);
        }
      }
      const own =
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        el.getAttribute("aria-label") ??
        el.getAttribute("title") ??
        el.getAttribute("placeholder") ??
        el.textContent ??
        "";
      return own.replaceAll(/\s+/g, " ").trim().slice(0, 48);
    },

    /**
     * 横向裁切方式：长写优先；实现没把 `overflow` 简写展开成长写时退回读简写的第一个值
     * （Chromium 里长写永远有值，走不到兜底）。
     * @param {Element} el
     */
    overflowXOf: (el) => {
      const style = window.getComputedStyle(el);
      return style.overflowX || (style.overflow.split(" ")[0] ?? "");
    },

    /**
     * 跨屏归并用的语义键：同一个外壳控件在每一屏都是同一个键。
     * @param {Element} el
     */
    keyOf: (el) =>
      [
        el.tagName.toLowerCase(),
        el instanceof HTMLElement ? (el.dataset["slot"] ?? "") : "",
        el.getAttribute("role") ?? "",
        api.nameOf(el),
      ].join("|"),

    /**
     * 定位用路径：向上最多 6 层，带 data-slot / id / 同名兄弟序号。
     * @param {Element} el
     */
    pathOf: (el) => {
      const parts = [];
      let current = /** @type {Element | null} */ (el);
      for (let depth = 0; current?.nodeType === 1 && depth < 6; depth += 1) {
        const here = current;
        const tag = here.tagName.toLowerCase();
        const slot = here instanceof HTMLElement ? here.dataset["slot"] : undefined;
        let part = slot ? `${tag}[data-slot=${slot}]` : tag;
        if (here.id) {
          parts.unshift(`${part}#${here.id}`);
          break;
        }
        const parent = /** @type {Element | null} */ (here.parentElement);
        if (parent) {
          const sameTag = [...parent.children].filter(
            (/** @type {Element} */ child) => child.tagName === here.tagName,
          );
          if (sameTag.length > 1) {
            part += `:nth(${String(sameTag.indexOf(here) + 1)})`;
          }
        }
        parts.unshift(part);
        current = parent;
      }
      return parts.join(" > ");
    },

    /**
     * 归属：这一处属于这一屏、浮层，还是外壳；`excluded` = 不进读数。
     *
     * 工作区是常驻视图栈（切走的页签仍挂载、靠 `hidden` + `aria-hidden` 叠着），
     * 所以「在不在这一屏上」要问最近的 `[data-view]` 容器有没有被 `aria-hidden`。
     * 路由页（首页 / 模型 / 工坊 / 设置 / 控件总览）有两类：套外壳的落在
     * `main[data-slot="sidebar-inset"]` 里（如首页）；不套外壳的 standalone 路由
     * 由页面根节点自己写 `data-view`（`/settings` / `/models` / `/ui-kit` /
     * `/workshop`，见相关记录）。两处都没有的才是真正的 shell。
     * @param {Element} el
     */
    regionOf: (el) => {
      if (el.closest('[aria-hidden="true"]') || el.closest("[inert]")) {
        return "excluded";
      }
      if (el.closest('[role="dialog"]')) {
        return "overlay";
      }
      const view = el.closest("[data-view]");
      if (view) {
        return view.getAttribute("aria-hidden") === "true" ? "excluded" : "view";
      }
      return el.closest('main[data-slot="sidebar-inset"]') ? "view" : "shell";
    },

    /** @param {Element} el */
    isVisible: (el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) {
        return false;
      }
      const style = window.getComputedStyle(el);
      return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
    },

    /**
     * 一棵子树的「长相」签名：自己 + 向上 4 层祖先 + 直接到来的子级，各自的轮廓 / 阴影 /
     * 四边框色 / 底色 / 文字色 / 透明度，外加 `::before` / `::after`。
     *
     * 为什么不止看自己：焦点环常画在别处 —— `focus-within` 的包裹层、`group-focus-visible:` 的子级、
     * 伪元素上的高亮条。只比自己会把这些全部误报成「看不见焦点」。
     * @param {Element} el
     */
    signatureOf: (el) => {
      /** @param {Element} node */
      const pick = (node) => {
        const style = window.getComputedStyle(node);
        return [
          style.outlineStyle,
          style.outlineWidth,
          style.outlineColor,
          style.outlineOffset,
          style.boxShadow,
          style.borderTopColor,
          style.borderRightColor,
          style.borderBottomColor,
          style.borderLeftColor,
          style.borderTopWidth,
          style.borderRightWidth,
          style.borderBottomWidth,
          style.borderLeftWidth,
          style.backgroundColor,
          style.color,
          style.opacity,
          style.textDecorationLine,
          style.filter,
        ].join("|");
      };
      /**
       * @param {Element} node
       * @param {string} tag
       */
      const pseudo = (node, tag) => {
        const style = window.getComputedStyle(node, tag);
        return [
          style.content,
          style.boxShadow,
          style.outlineStyle,
          style.outlineColor,
          style.backgroundColor,
          style.borderTopColor,
          style.opacity,
        ].join(",");
      };
      const parts = [];
      let depth = 0;
      for (
        let node = /** @type {Element | null} */ (el);
        node?.nodeType === 1 && depth < 4;
        node = /** @type {Element | null} */ (node.parentElement)
      ) {
        parts.push(pick(node), pseudo(node, "::before"), pseudo(node, "::after"));
        depth += 1;
      }
      for (const child of el.children) {
        parts.push(pick(child));
      }
      return parts.join("\n");
    },

    /**
     * Tab 序列里的站点：可见、没被禁用、tabIndex 不为负、不在 aria-hidden / inert 里的可交互元素。
     * 页内三个函数（拍底片 / 读当前焦点 / 跳过内嵌页）都从这一份取，免得三处各筛一遍、口径漂开。
     */
    tabbableSites: () => {
      const sites = [];
      for (const el of document.querySelectorAll(api.interactiveSelector)) {
        /* 只留真能 `.focus()` 的（HTML / SVG）：后面的页内函数要对站点直接调 focus。 */
        if (!(el instanceof HTMLElement) && !(el instanceof SVGElement)) {
          continue;
        }
        if (api.regionOf(el) === "excluded") {
          continue;
        }
        if (
          el.matches(":disabled") ||
          el.getAttribute("aria-disabled") === "true" ||
          el.tabIndex < 0
        ) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1) {
          continue;
        }
        sites.push(el);
      }
      return sites;
    },

    /** 当前焦点的读数；焦点不在页内（落回 body / html）时为 null。 */
    describeFocused: () => {
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) {
        return null;
      }
      let focusVisible = null;
      try {
        focusVisible = el.matches(":focus-visible");
      } catch {
        /* 选择器引擎不认 `:focus-visible` 时留空，判读时按「不计数」处理。 */
      }
      return {
        ...api.describeInteractive(el),
        focusVisible,
        inFrame: el.tagName === "IFRAME",
        sig: api.signatureOf(el),
      };
    },

    /** @param {Element} el */
    describeInteractive: (el) => {
      const rect = api.rectOf(el);
      return {
        h: rect.h,
        key: api.keyOf(el),
        name: api.nameOf(el),
        path: api.pathOf(el),
        region: api.regionOf(el),
        role: el.getAttribute("role") ?? "",
        tag: el.tagName.toLowerCase(),
        w: rect.w,
        x: rect.x,
        y: rect.y,
      };
    },

    /**
     * 一处文字的读数：几何（含 scroll / client 尺寸）、是否在裁切、有没有看全入口、计算样式。
     * @param {Element} el
     */
    describeText: (el) => {
      const style = window.getComputedStyle(el);
      const rect = api.rectOf(el);
      const way =
        el.hasAttribute("title") ||
        el.hasAttribute("aria-label") ||
        el.hasAttribute("aria-labelledby") ||
        el.hasAttribute("aria-describedby") ||
        Boolean(el.closest('[data-slot="tooltip-trigger"]'));
      return {
        ch: el.clientHeight,
        color: style.color,
        cw: el.clientWidth,
        ellipsis: style.textOverflow.includes("ellipsis"),
        fontFamily: style.fontFamily.split(",")[0]?.trim() ?? "",
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
        h: rect.h,
        lineClamp: style.getPropertyValue("-webkit-line-clamp"),
        overflowX: api.overflowXOf(el),
        path: api.pathOf(el),
        region: api.regionOf(el),
        sh: el.scrollHeight,
        sw: el.scrollWidth,
        tag: el.tagName.toLowerCase(),
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        text: (el.textContent ?? "").replaceAll(/\s+/g, " ").trim().slice(0, 60),
        w: rect.w,
        way,
      };
    },
  };
  /* 名字写死字面量：安装器自己也是页内函数，序列化之后引用不到模块常量。 */
  Reflect.set(window, "__designAudit", api);
  return Object.keys(api).sort();
}

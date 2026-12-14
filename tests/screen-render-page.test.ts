// @vitest-environment happy-dom
/**
 * 页内探针在 DOM 里怎么读（ISSUE #6134，规范 03 §3.16.4）。
 *
 * 这些函数平时被 `page.evaluate` 序列化进**真浏览器**执行；这里在 happy-dom 里直接调它们，
 * 几何（盒子尺寸 / scroll 与 client 尺寸）逐个元素打桩 —— DOM 实现不算布局，桩就是布局。
 * 钉的是判读口径：归属怎么分、截断怎么算、哪些站点进 Tab 序列、焦点环怎么比。
 *
 * 用 happy-dom 而不是 jsdom：这里只用到元素查询、焦点与内联样式的计算样式，
 * 不需要 jsdom 那几处更高保真的差异（`vitest.config.ts` 的 DOM 档默认就是它）。
 */
import { beforeEach, describe, expect, it } from "vitest";

import {
  censusDom,
  focusAfterFrames,
  focusFirst,
  installDomRuntime,
  listFocusables,
  readActive,
} from "../scripts/devtools/screen-render-probes.mjs";
import {
  probeForcedColors,
  probeReducedMotion,
} from "../scripts/devtools/screen-render-media-probes.mjs";
import { deriveTruncated, judgeFocus } from "../scripts/devtools/screen-render-derive.mjs";

/**
 * 这几条用例会触到的页内助手成员（形状以探针模块里的 `PageRuntime` 为准，这里只列用得到的）。
 */
type UsedRuntime = {
  regionOf(el: Element): string;
  tabbableSites(): Array<Element>;
};

/** 页内助手是不是装上了（`installDomRuntime` 会把它装到 `window.__designAudit`）。 */
function isRuntime(value: unknown): value is UsedRuntime {
  return (
    typeof value === "object" &&
    value !== null &&
    "regionOf" in value &&
    typeof value.regionOf === "function" &&
    "tabbableSites" in value &&
    typeof value.tabbableSites === "function"
  );
}

/** 页内助手（`installDomRuntime` 装到 `window.__designAudit` 上的那一份）。 */
function api(): UsedRuntime {
  const runtime: unknown = Reflect.get(window, "__designAudit");
  if (!isRuntime(runtime)) {
    throw new Error("页内助手没装上（先调 installDomRuntime）");
  }
  return runtime;
}

/** 造一个盒子（DOM 实现不算布局，读数要用多少就给多少）。 */
function rect(width: number, height: number): DOMRect {
  return new DOMRect(0, 0, width, height);
}

/** 让一个元素「可见」：给一个非零盒子。 */
function show(selector: string, width = 100, height = 20): Element {
  const el = document.querySelector(selector);
  if (!el) {
    throw new Error(`测试 DOM 里没有 ${selector}`);
  }
  Object.defineProperty(el, "getBoundingClientRect", {
    configurable: true,
    value: () => rect(width, height),
  });
  return el;
}

/** 给一个元素一个带位置的盒子（间距 / 对齐读数要 x / y）。 */
function place(selector: string, x: number, y: number, width: number, height: number): Element {
  const el = document.querySelector(selector);
  if (!el) {
    throw new Error(`测试 DOM 里没有 ${selector}`);
  }
  Object.defineProperty(el, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(x, y, width, height),
  });
  return el;
}

/**
 * 给一个元素打上 scroll / client 尺寸（短名 → 真属性名：DOM 实现不算布局，探针读的是真属性）。
 */
function size(el: Element, sizes: { ch: number; cw: number; sh: number; sw: number }): void {
  const names: Record<string, string> = {
    ch: "clientHeight",
    cw: "clientWidth",
    sh: "scrollHeight",
    sw: "scrollWidth",
  };
  for (const [key, value] of Object.entries<number>(sizes)) {
    const name = names[key];
    if (name === undefined) {
      throw new Error(`尺寸短名「${key}」没有对应的真属性名`);
    }
    Object.defineProperty(el, name, { configurable: true, value });
  }
}

/** 挂一段 DOM、装上页内助手。 */
function mount(html: string): void {
  document.body.innerHTML = html;
  installDomRuntime();
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("归属：这一处属于这一屏、浮层，还是外壳", () => {
  it("常驻视图栈里被 aria-hidden 的那一页不进读数；当前页的算这一屏", () => {
    mount(`
      <main data-slot="sidebar-inset">
        <div data-view="a" aria-hidden="true"><button id="stale">切走的页签</button></div>
        <div data-view="b"><button id="current">当前页签</button></div>
      </main>
    `);
    expect(api().regionOf(show("#stale"))).toBe("excluded");
    expect(api().regionOf(show("#current"))).toBe("view");
  });

  it("standalone 路由的内容区由页面根 data-view 标记（/settings 不套侧栏壳）", () => {
    mount(`<div class="contents" data-view="settings"><p id="copy">设置分区</p></div>`);
    expect(api().regionOf(show("#copy"))).toBe("view");
  });

  it("路由页没有 data-view：落在外壳 main 里的就是这一屏", () => {
    mount(`<main data-slot="sidebar-inset"><p id="copy">路由页上的一段字</p></main>`);
    expect(api().regionOf(show("#copy"))).toBe("view");
  });

  it("main 之外是外壳；role=dialog 里是浮层；aria-hidden / inert 里的不进读数", () => {
    mount(`
      <main data-slot="sidebar-inset"><p id="copy">字</p></main>
      <nav><button id="shell-button">侧栏</button></nav>
      <div role="dialog"><button id="dialog-button">浮层里</button></div>
      <div aria-hidden="true"><button id="muted">读屏不看</button></div>
      <div inert><button id="inert">不可交互</button></div>
    `);
    expect(api().regionOf(show("#shell-button"))).toBe("shell");
    expect(api().regionOf(show("#dialog-button"))).toBe("overlay");
    expect(api().regionOf(show("#muted"))).toBe("excluded");
    expect(api().regionOf(show("#inert"))).toBe("excluded");
  });
});

describe("真截断：裁了、真放不下、而且不是被收起来的", () => {
  it("放不下的才报；有 title 的在证据里写明有看全入口", () => {
    mount(`
      <main data-slot="sidebar-inset">
        <span id="cut" style="overflow: hidden; white-space: nowrap">很长的模型名称</span>
        <span id="fits" style="overflow: hidden; white-space: nowrap">短</span>
        <span id="titled" title="另一个很长的名字（全）" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap">另一个很长的名字</span>
      </main>
    `);
    size(show("#cut", 40, 16), { ch: 16, cw: 40, sh: 16, sw: 120 });
    size(show("#fits", 200, 16), { ch: 16, cw: 200, sh: 16, sw: 20 });
    size(show("#titled", 40, 16), { ch: 16, cw: 40, sh: 16, sw: 120 });

    const found = deriveTruncated(censusDom());
    expect(found.map((item) => item.name)).toEqual(["「很长的模型名称」", "「另一个很长的名字」"]);
    expect(found[0]?.reason).toContain("可见 40px，需要 120px");
    expect(found[0]?.reason).toContain("没有看全入口");
    expect(found[1]?.reason).toContain("有看全入口");
    expect(found[0]?.region).toBe("view");
  });

  it("普查同时收可交互元素、横向滚动容器与页面宽度", () => {
    mount(`
      <main data-slot="sidebar-inset">
        <button id="action">动作</button>
        <div id="scroller" style="overflow-x: auto"><span style="white-space: nowrap">很宽的一行</span></div>
      </main>
    `);
    show("#action", 48, 24);
    size(show("#scroller", 100, 20), { ch: 20, cw: 100, sh: 20, sw: 300 });

    const census = censusDom();
    expect(census?.interactive.map((item) => item.path)).toContain("button#action");
    expect(census?.scrollers.map((item) => item.path)).toContain("div#scroller");
    expect(census?.page).not.toBeNull();
  });
});

describe("高对比度档：前景与有效底色同色 ⇒ 图标 / 文字不可辨", () => {
  it("同色的图标与文字各算一处；不同的不报；纯色块单独计数", () => {
    mount(`
      <main data-slot="sidebar-inset" style="background-color: rgb(9, 9, 9)">
        <button id="save"><svg id="same" aria-hidden="true" style="color: rgb(9, 9, 9)"><path></path></svg></button>
        <button id="trash"><svg id="diff" style="color: rgb(20, 20, 20)"><path></path></svg></button>
        <span id="copy" style="color: rgb(9, 9, 9)">同色文字</span>
        <div id="swatch" style="background-color: rgb(5, 5, 5)"></div>
      </main>
    `);
    for (const id of ["#same", "#diff", "#copy", "#swatch"]) {
      show(id);
    }

    const raw = probeForcedColors();
    expect(raw?.icons).toBe(2);
    expect(raw?.indistinguishable).toHaveLength(1);
    expect(raw?.indistinguishable[0]?.path).toContain("svg#same");
    expect(raw?.text).toHaveLength(1);
    expect(raw?.text[0]?.text).toBe("同色文字");
    expect(raw?.colorOnlyBlocks).toHaveLength(1);
    expect(raw?.colorOnlyBlocks[0]?.path).toContain("div#swatch");
  });
});

describe("减少动效档：仍在跑的动画 / 过渡逐处点名", () => {
  it("running 的按目标路径给出；隐藏与 aria-hidden 里的跳过", () => {
    mount(`
      <main data-slot="sidebar-inset">
        <div id="spinner"></div>
        <div aria-hidden="true"><div id="muted"></div></div>
      </main>
    `);
    show("#spinner");
    show("#muted");
    const target = document.querySelector("#spinner");
    const muted = document.querySelector("#muted");
    const animation = {
      animationName: "spin",
      constructor: { name: "CSSAnimation" },
      effect: {
        getTiming: () => ({ duration: 1000, iterations: Number.POSITIVE_INFINITY }),
        target,
      },
      playState: "running",
    };
    const mutedAnimation = {
      animationName: "pulse",
      constructor: { name: "CSSAnimation" },
      effect: { getTiming: () => ({ duration: 200, iterations: 1 }), target: muted },
      playState: "running",
    };
    const original =
      typeof document.getAnimations === "function"
        ? document.getAnimations.bind(document)
        : () => [];
    Object.defineProperty(document, "getAnimations", {
      configurable: true,
      value: () => [animation, mutedAnimation],
    });
    try {
      const raw = probeReducedMotion();
      expect(raw?.running).toHaveLength(1);
      expect(raw?.running[0]?.name).toBe("spin");
      expect(raw?.running[0]?.infinite).toBe(true);
      expect(raw?.running[0]?.path).toContain("#spinner");
    } finally {
      Object.defineProperty(document, "getAnimations", {
        configurable: true,
        value: original,
      });
    }
  });
});

describe("可见盒子 rect 集合（间距 / 对齐读数的输入）", () => {
  it("给 x/y/w/h、父路径、兄弟下标与是否有直接文字；svg 绘制面不进", () => {
    mount(`
      <main data-slot="sidebar-inset">
        <div id="row">
          <button id="a">甲</button>
          <button id="b">乙</button>
        </div>
        <svg id="icon"><path d="M0 0h4v4H0z"/></svg>
      </main>
    `);
    place("#row", 10, 10, 200, 24);
    place("#a", 10, 10, 40, 20);
    place("#b", 60, 10, 40, 20);
    place("#icon", 10, 50, 16, 16);

    const census = censusDom();
    const a = census?.boxes.find((box) => box.path.includes("button#a"));
    expect(a).toMatchObject({
      h: 20,
      parent: "div#row",
      sibling: 0,
      tag: "button",
      text: true,
      w: 40,
      x: 10,
      y: 10,
    });
    const b = census?.boxes.find((box) => box.path.includes("button#b"));
    expect(b?.sibling).toBe(1);
    expect(census?.boxes.some((box) => box.tag === "svg" || box.tag === "path")).toBe(false);
  });
});

describe("Tab 站点与焦点读数", () => {
  it("禁用的、aria-hidden 里的、没有尺寸的不进 Tab 序列", () => {
    mount(`
      <main data-slot="sidebar-inset">
        <button id="first">一</button>
        <button id="off" disabled>二</button>
        <div id="region" tabindex="0">可聚焦的滚动区</div>
        <div aria-hidden="true"><button id="muted">三</button></div>
        <button id="zero">四</button>
      </main>
    `);
    show("#first");
    show("#off");
    show("#region");
    show("#muted");
    // #zero 不给盒子 ⇒ 没有尺寸 ⇒ 不算站点。

    const sites: Array<string> = api()
      .tabbableSites()
      .map((el: Element) => el.id);
    expect(sites).toEqual(["first", "region"]);
  });

  it("focusFirst 落在第一个站点；焦点进内嵌页后接到它后面的站点", () => {
    mount(`
      <main data-slot="sidebar-inset">
        <button id="one">一</button>
        <iframe id="frame" tabindex="0" srcdoc="<!doctype html><title>内嵌页</title>"></iframe>
        <button id="two">二</button>
        <button id="three">三</button>
      </main>
    `);
    for (const id of ["#one", "#frame", "#two", "#three"]) {
      show(id);
    }
    const first = focusFirst();
    expect(first?.name).toBe("一");
    expect(first?.inFrame).toBe(false);

    document.querySelector<HTMLIFrameElement>("#frame")?.focus();
    expect(readActive()?.inFrame).toBe(true);
    const afterFrame = focusAfterFrames();
    expect(afterFrame?.name).toBe("二");
  });

  it("焦点环：聚焦后样式变了的看得见；一点没变的看不见", () => {
    mount(`
      <main data-slot="sidebar-inset">
        <button id="ring">有环</button>
        <button id="bare">没环</button>
      </main>
    `);
    show("#ring");
    show("#bare");
    document.querySelector("#ring")?.addEventListener("focus", (event) => {
      const el = event.currentTarget;
      if (el instanceof HTMLElement) {
        el.style.setProperty("outline-style", "solid");
        el.style.setProperty("outline-width", "2px");
        el.style.setProperty("outline-color", "red");
      }
    });
    const base = new Map(listFocusables().map((site) => [site.path, site.sig]));

    const ringStep = focusFirst();
    expect(ringStep?.name).toBe("有环");
    expect(
      judgeFocus(ringStep ?? { focusVisible: true, sig: "" }, base.get(ringStep?.path ?? ""))
        .visible,
    ).toBe(true);

    document.querySelector<HTMLElement>("#bare")?.focus();
    const bareStep = readActive();
    expect(bareStep?.name).toBe("没环");
    expect(
      judgeFocus(bareStep ?? { focusVisible: true, sig: "" }, base.get(bareStep?.path ?? ""))
        .visible,
    ).toBe(false);
  });
});

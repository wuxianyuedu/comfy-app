#!/usr/bin/env node
/**
 * screenshot-view-routes.mjs — 「这个参数是侧栏 view 名，还是应用内路由」的**唯一出处**
 * （ISSUE #6394）。
 *
 * ## 它解决什么
 *
 * `pnpm screenshot <路由>` 的第一个位置参数会被直接 `page.goto()`。而本仓多数「屏」
 * 是 `/workspace` 上的 view 切换（`WorkspaceViewStack` 按 `NavItems` 的 view id 切组件），
 * **没有独立路由**：`pnpm screenshot works` 拍到的是 `/works` 上的 404 空态，而 404 页
 * 看起来「渲染正常」、读数一句都不红 —— 下一屏（history / queue / settings 一类）
 * 按文档直觉照抄会再拍一张 404。
 *
 * 本模块把「哪些取值是 view 名、对应怎么点到它」收成一张表，供
 * `scripts/devtools/screenshot.mjs` 在起应用之前判一次：命中就拒绝并念出可复跑的
 * 形状，**不替调用方拍板、不静默改成 --click**（view 能不能点到要看当前界面的入口）。
 *
 * ## 口径（三条）
 *
 * · **表是手写的第二份，故意如此**：`NavItems` 在 `src/**` 里是 TSX、还会 import
 *   `lucide-react` / `components/**`，脚本侧 `.mjs` 引不动它（引了就等于把整个视图层
 *   拖进 Node 宿主）。所以 view id / 标签在这里登记一份，由
 *   `tests/screenshot-view-routes.test.ts` 与 `src/components/studio/panels/NavItems.tsx`
 *   逐项对账 —— 漂移会被那次对账当场喊出来，不靠人记。
 * · **`route` 为空的是「只能靠点」的屏**：它们工作区内的住址就是 `/workspace` 上切 view。
 *   `route` 有值的是真路由（`/settings`），或者「切成它之前得先到的那一页」
 *   （`home` / `works` → `/workspace`）。
 * · **点击选择器用 label 而不是 DOM 结构**：`--click` 走 Playwright 的文本选择器，
 *   e2e spec 里点侧栏用的也是同一形状（`getByRole("button", { name: label })`）。
 */

/**
 * @typedef {{input: string, label: string, click: string, route: string | null}} ViewNameVerdict
 */

/**
 * 侧栏 view 名登记表：key 是 `NavItems` 的 view id，也是文档 / 用户嘴里最常照抄的形状。
 * 比 id 宽的匹配见 {@link viewNameVerdict}（侧栏标签、汉字「项」名都算）。
 *
 * @type {Record<string, {label: string, route: string | null}>}
 */
export const VIEW_NAMES = {
  home: { label: "首页", route: "/workspace" },
  models: { label: "模型", route: null },
  assets: { label: "资产库", route: null },
  referenceLibrary: { label: "参考素材库", route: null },
  characters: { label: "角色库", route: null },
  style: { label: "风格库", route: null },
  face: { label: "脸库", route: null },
  costumes: { label: "服饰库", route: null },
  accessories: { label: "装饰库", route: null },
  effects: { label: "特效库", route: null },
  codefilm: { label: "代码成片", route: null },
  history: { label: "历史", route: null },
  queue: { label: "队列", route: null },
  comfyui: { label: "ComfyUI", route: null },
  /* 设置是**真实路由**：这一项的作用是把「用 view id 当路由」的写法接回它的路由。 */
  settings: { label: "设置", route: "/settings" },
  uiKit: { label: "UI 控件总览", route: null },
  workflows: { label: "工作流库", route: null },
  "model-adapters": { label: "模型适配", route: null },
  "model-test": { label: "测试模型", route: null },
  "mode-contract": { label: "模式契约", route: null },
  console: { label: "控制台", route: null },
  /* 项目页签：不属于任何全局路由，占的是项目页面的那一格（点了才知道有没有项目）。 */
  project: { label: "主页", route: null },
  canvas: { label: "画布", route: null },
  workshop: { label: "工坊", route: null },
  library: { label: "资源库", route: null },
  outputs: { label: "产出", route: null },
  film: { label: "成片", route: null },
  /* 侧栏底部入口（`PROJECTS_ENTRY`）—— 「所有项目」那一屏。它恰好是 ISSUE #6394
   * 的现场：`pnpm screenshot works` 拍到的是 404，而正确的住址是 /workspace。 */
  works: { label: "项目", route: "/workspace" },
};

/** 侧栏标签 → view id（`首页` / `历史` / `项目` 这些用户嘴里的名字）。 */
const LABELS = new Map(
  Object.entries(VIEW_NAMES).map(([id, entry]) => [entry.label.toLowerCase(), id]),
);

/**
 * 路由归一化到「可比形状」：去掉开头斜杠、去掉尾斜杠、小写（`/History/` → `history`）。
 *
 * @param {string} route
 * @returns {string}
 */
export function routeKey(route) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  return String(route ?? "")
    .trim()
    .replaceAll(/^\/+|\/+$/gu, "")
    .toLowerCase();
}

/** 登记表里出现过的真路由（去斜杠、小写后比）。 */
const ROUTES = new Set(
  Object.values(VIEW_NAMES)
    .map((entry) => entry.route)
    .filter((route) => typeof route === "string")
    .map((route) => routeKey(route)),
);

/**
 * 这个路由是不是登记表里那个「有自己路由」的屏（`/settings` / `/workspace`）。
 *
 * @param {string} route
 * @returns {boolean}
 */
export function isRegisteredRoute(route) {
  return ROUTES.has(routeKey(route));
}

/**
 * 这个路由参数**看着像已知侧栏 view 名**吗？是的话给出可复跑的形状，否给 `null`。
 *
 * 判定顺序（先严后宽）：
 *  1. 与 view id 同名（不分大小写）：`works` / `history` / `model-adapters`；
 *  2. 与侧栏标签同名：`项目` / `历史` / `设置`；
 *  3. 第 2 条的中文 `<标签>页`（`历史页` / `项目页`）—— 用户把「那一屏」写成路由的常见形态。
 *
 * 命中但有自己路由的（`home` → `/workspace`）照样拒绝：调用方写的是 view 名，
 * 报错里把真路由念出来比静默放行更省一次误会。而**写成路由**（`/workspace`）不拒 ——
 * 那是能直接跑的入口，由 {@link isRegisteredRoute} 先放过去。
 *
 * @param {string} route 归一化后的路由（`parseArgs().route`）
 * @returns {ViewNameVerdict | null}
 */
export function viewNameVerdict(route) {
  const key = routeKey(route);
  if (key === "") {
    return null;
  }
  /* 真路由优先：表里登记过 `route` 的那几项同时也是合法入口 —— 拒掉
   * `pnpm screenshot /settings` 就是把「照抄文档第一句」判成错。写成 view 名
   * （`works` / `history`）才拒绝并念出可复跑的形状。 */
  if (isRegisteredRoute(route)) {
    return null;
  }
  const id = Object.hasOwn(VIEW_NAMES, key)
    ? key
    : (LABELS.get(key) ?? LABELS.get(key.replace(/页$/u, "")));
  const entry = id ? VIEW_NAMES[id] : null;
  if (!entry) {
    return null;
  }
  return {
    input: route,
    label: entry.label,
    route: entry.route,
    click: `button:has-text('${entry.label}')`,
  };
}

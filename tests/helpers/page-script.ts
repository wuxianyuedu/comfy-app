/**
 * 启动页内联脚本的执行夹具（`tests/splash-*.test.ts` 共用）。
 *
 * 启动页的「实现」是 `src-tauri/splash-assets/index.html` 里那一段内联 `<script>` ——
 * 它不是模块、没有导出，用例要验它就只能**按浏览器语义把它跑起来**再取成员：
 * jsdom 里唯一的执行路径是 `window.eval`（`new Function` 拿不到页面作用域里的
 * `document` / 事件监听顺序，且与真浏览器不同源）。
 *
 * 所以 `no-eval` 在这一处是**台账禁用**而不是改写：被执行的字符串是仓库里那份页面
 * 自己的脚本（`html` 由用例从固定路径读入），不是外部输入；要换成「导入模块」得先把
 * 启动页的内联脚本抽成可 import 的源文件，那是另一件事（改页面打包方式），不在清账批里。
 *
 * 形状守卫仍留在各用例那头：这里只交回 `unknown`，收窄是调用方的判据。
 */
const PAGE_REL = "src-tauri/splash-assets/index.html";

/** 从页面 HTML 里取出内联 `<script>` 的正文（页面只有这一段）。 */
export function pageScript(html: string): string {
  const match = /<script>(?<body>[\s\S]*?)<\/script>/i.exec(html);
  const body = match?.groups?.["body"] ?? "";
  if (body === "") {
    throw new Error(`${PAGE_REL} 里找不到内联 <script>`);
  }
  return body;
}

/**
 * 按浏览器语义执行页面脚本，并取出它挂出来的成员表达式。
 *
 * @param html 页面 HTML（用例从 `PAGE_REL` 读入）
 * @param members 成员表达式，例如 `{ updateUI }` / `{ renderLog }`
 */
export function evaluatePageScript(html: string, members: string): unknown {
  // oxlint-disable-next-line no-eval -- 被测对象就是页面自身的内联脚本，见文件头（jsdom 里没有第二种执行路径）
  return window.eval(`${pageScript(html)}\n;(${members})`);
}

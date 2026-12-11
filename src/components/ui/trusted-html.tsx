/**
 * 已消毒 HTML 的唯一落地点（ISSUE #6444 清账批：`react/no-danger`）。
 *
 * ## 为什么要有这一层
 *
 * `react/no-danger` 判的是 `dangerouslySetInnerHTML` —— 风险不是「用了这个 prop」，而是
 * 「注入的字符串**有没有过消毒器**」。视图里直接写这个 prop，读者只能靠猜；同一个理由
 * 在三个文件里各抄一遍，第四处新加的时候就没人再抄了。
 *
 * 所以把「注入点」收成一份：调用方只能把**已经过 `DOMPurify`** 的 HTML 交进来。消毒器与
 * 白名单的唯一出处是 `src/lib/markdown/render.ts`（`markdownToHtml` → DOMPurify →
 * `sanitize-config.ts` 的白名单；XSS 边界的实测见 `src/lib/markdown/render.test.ts` 与
 * `html.test.ts`）。这里只做一件事：把那个 prop 写一次，并把输入契约写清楚。
 *
 * ## 不做什么
 *
 * 不在这里二次消毒：`markdownToHtml` 的产物已经是安全 HTML，再过一遍会把
 * `applyElementStyles` 打上去的内联样式洗掉。也不接受任意字符串 —— 传进来之前必须来自
 * 上面那条渲染链，这一点靠调用点注释与评审，不靠运行时判断（运行时判不出「安全」）。
 */
export type TrustedHtmlProps = React.ComponentProps<"div"> & {
  /** 已过 `markdownToHtml`（DOMPurify + 白名单）的 HTML。 */
  html: string;
};

export const TrustedHtml = ({ html, ...rest }: TrustedHtmlProps) => (
  <div
    // oxlint-disable-next-line no-danger -- 本组件就是「已消毒 HTML」的唯一注入点，见文件头
    dangerouslySetInnerHTML={{ __html: html }}
    {...rest}
  />
);

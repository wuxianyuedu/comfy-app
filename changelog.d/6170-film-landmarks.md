## Fixed

- **成片屏的地标结构不合规**（ISSUE #6170）：这一屏渲染在外壳 `SidebarInset` 的 `<main>`
  之内，而它自己又带了一个 `<main>`，于是地标**嵌套 + 重复**；两侧 `<aside>` 都没有
  可访问名，`landmark-unique` 判不出哪个是哪个；状态栏还把 `role="status"` 挂在了
  `<footer>` 上（`footer` 的地标角色是 `contentinfo`，`aria-allowed-role` 不允许它再
  声明 `status`）。读屏的「跳到主内容 / 按地标导航」在这一屏上会指错或重复。
  - 中栏改 `section[aria-label="成片预览与时间线"]`，不再自造 `<main>`；左右 `<aside>`
    分别补 `aria-label="分镜列表"` / `"镜头属性"`。
  - `role="status"` 下移到状态文本的那个 `<span>`（带 `aria-live="polite"`）——
    要播报的本来也只是那串状态文本，不是一个地标。
  - 回归由 `FilmStudio.test.tsx` 的两条新用例钉住：零 `<main>` + 三枚地标唯一可访问名、
    `role="status"` 不在 `<footer>` 上且仍在播报状态文本。

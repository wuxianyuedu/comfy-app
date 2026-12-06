## Fixed

- **画布右上角的生产进度条补可访问名**（ISSUE #6164）：`CanvasProgressIndicator` 此前只给
  `ProgressBar` 传可见文案 `label`，而 `ui/progress-bar` 文件头写明「可见文案 `label` 不构成
  progressbar 的可访问名，两者不互相替代」——`role="progressbar"` 的可访问名只来自 `ariaLabel`。
  没传 ⇒ `pnpm design:audit:render --screen canvas` 的 axe 报 `aria-progressbar-name`
  （`aria-label attribute does not exist or is empty`），读屏用户不知道它在报什么进度。
  - 改法：`ariaLabel` 给「可见文案 + 百分比」（未合成 `生产进度 N%`、已合成
    `生产进度 · 已合成 100%`）——既满足 WCAG 2.5.3「标签名内含可见文字」，又把只画在右侧、
    未与 role 关联的 N% 报给读屏。
  - 用例：`CanvasProgressIndicator.test.tsx` 加两条，钉住 `role="progressbar"` 的
    `aria-label` 含「生产进度」与百分比、已合成态含「已合成」措辞（把这条 a11y 回归锁住）。

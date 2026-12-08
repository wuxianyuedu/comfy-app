## Fixed

- `design:audit:render` 剩余候选逐条复核（#6371）：`ViewableImage` 加载失败时把可见「图片不可用」写进可访问名（历史 label mismatch 4 处）；队列「移到…」aria-label 纳入可见文字（5 处）；执行总控可见文字补空格使名称一致（shell label mismatch）；`Disclosure` 触发行 `min-h-6`（工坊 21→24px）；工坊页顶层 `<main>` + 编辑器内层 `<main>`→`<div>`（landmark/region 共 4 处清零）；底部状态栏改 `<footer>` landmark；侧栏折叠轨 16→24px 宽。复算：工坊渲染态 0 候选 / 0 小目标；历史 12→7、队列 39→32，剩余为 checkbox/switch/range 的伪元素或隐藏 input、带 Hint 的截断、混排字号的近似对齐等已登记例外。

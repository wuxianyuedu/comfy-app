## Fixed

- 历史卡片悬停覆盖层不再被下一行遮挡、上下拼接不再割裂（#5627）：虚拟网格每行是 `position:absolute + transform:translateY`，`transform` 自带层叠上下文，卡片身上的 `hover:z-base` 跨不过兄弟行；提层改落在行 div 上（鼠标 hover 与键盘 focus-within 两态都用 `z-base` 刻度类名）。卡片 hover / focus-within 时去掉底部圆角与底边框，面板补 `border-x border-b`、`-inset-x-px` 与卡片边框对齐、背景跟随 `group-hover:bg-subtle`，上下拼成一张连续圆角卡片，中间由动作区自带的 `border-t` 分隔。
- 修正 `docs/product/feature-specs.md` 里残留的旧 `grid-rows-[0fr]` 悬停口径（#5607 已改为覆盖面板），与下方描述统一。

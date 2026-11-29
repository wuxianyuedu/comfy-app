## Fixed

- **页签切换不再重渲所有已打开的页签**：`WorkspaceViewStack` 此前在 `tabs.map` 里现造
  每一页的元素树，父级每次切页都重渲所有页签，藏在 `<Activity mode="hidden">` 里的
  重库（脸 / 服饰 / 装饰各约 492 个 DOM 节点）每切一次都做一遍 deferred 渲染，叠加
  Chrome 对 `aria-hidden` 切换的无障碍树 / 布局重算，就是切页签的卡感来源。
  现在每页收成 memo 的 `ViewPane`，接线收成一份 `useMemo` 稳定的对象；切页签时
  只有「刚激活」与「刚切走」两页的 props 会变，其余隐藏页整棵 bail out。
  「界面打开时刻」也从全栈唯一的函数 context 改为逐页签传 `number | null` 原始值，
  避免 context value 变更穿透 Activity 的 offscreen bailout。
  CDP 实测（生产 standalone，开 10 个页签）：切到 ComfyUI 时三个隐藏重库的渲染
  次数 3 → 0，单次切换 `ScriptDuration` ~21ms → ~6ms，`RecalcStyleCount` 16 → 2。

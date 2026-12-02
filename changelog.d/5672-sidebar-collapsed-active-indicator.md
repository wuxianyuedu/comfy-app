## Fixed

- **侧栏收成图标轨时，选中项的粗竖线看得见了，打开态胶片也不再变大**（#5672）：
  折叠档那枚浅底胶片此前取 `size-8`（32px），正好铺满 32px 的按钮 —— ①「已打开界面」
  的图标背景因此**比展开时更大**，同一枚图标在两档里不同大；②按钮左缘那枚品牌色粗竖线
  （`data-active:before`）被胶片整条盖住，收起后看不出「当前在哪一项」，悬停时胶片向右
  长 8px、居中生长 4px，把那 2px 压得更死。
  两处一起收：折叠档胶片改回与展开档同大的 `size-7`（28px，居中，左右各让出 2px）；
  竖线**不外移**（外移会被 `SidebarContent` 图标档的 `overflow-hidden` 裁掉），改为在图标轨
  这一档把它抬到胶片之上（`group-data-[collapsible=icon]:before:z-10`）—— 竖线仍答「当前
  在哪一项」，胶片仍答「这一页开着」，收起、悬停时两件都读得到。
  回归判据在 `src/components/studio/AppShell.sidebar-open-state.test.tsx`：折叠档胶片不再
  是 `size-8`（两档同大）、且按钮挂着 `group-data-[collapsible=icon]:before:z-10`
  （竖线抬到胶片之上、位置仍在按钮内左缘 `before:left-0`）。

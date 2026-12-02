## Fixed

- **首页侧栏导航补上选中态**（#5689）：当前视图停在首页时，「首页」与其它导航项
  一样挂 `isActive` / `data-active`，显示选中底色与选中框；切到别的视图后不亮。
  移除 ISSUE #4813 留下的 `item.id !== "home"` 两处例外（按钮与折叠态胶片的
  `data-active`），回归用例同步改为「首页 active → 挂 data-active」。

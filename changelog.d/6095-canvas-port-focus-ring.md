## Fixed

画布工作流节点的端口输入框（#6095）：裸 `<input>` 只写了 `outline-none`、没有替代焦点环，Tab 聚焦时看不见焦点。补 `focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/50`；同批给画布缩放输入、数字步进器、属性多选搜索、连线端口输入与角色名输入等 7 处原生输入框补上焦点环。`pnpm design:audit` 的焦点环探针扩到裸 `outline-none`（只对原生可聚焦控件计入，静态容器与自带 ring 的自定义基元不误报），并补对应用例；画布屏焦点环候选清零。

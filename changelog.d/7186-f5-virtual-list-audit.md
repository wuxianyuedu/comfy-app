## Changed

台账 F5 订正并勾销：不再写死「虚拟滚动 2 处 / `next/dynamic` 2 处」这类已漂数字，大列表虚拟化统一由 `docs/standards/02-性能规范.md` §2.6 接住；已核对 `src/components/**/*List*.tsx` 候选，大列表容器均有虚拟化（`useVirtualizer` 或日志自研窗口），其余为固定预设 / 表单错误 / 浮层选项 / 单集分镜左栏 / 列表子件，无新增长列表缺口。删掉 F5 的未勾项承接单索引行。

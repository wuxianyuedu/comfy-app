## Fixed

- 历史列表顶部空白（#5414）：虚拟行的 `translateY` 直接用了含 `scrollMargin` 的 `vi.start`，而列表容器本身已位于滚动容器内 `offsetTop` 处，整列再下移一次——日期分组下方空出约 100px，分组越多错位越大。抽出 `virtualRowOffset(start, scrollMargin)`，队列 / 历史 / 项目产出三处共用；回归用例同时钉住纯函数读数与源码调用形状（jsdom 里 offsetTop / clientHeight 恒 0，行为用例抓不到）。纯派生模块按 `ui/dialog-overlay` 先例补了 story（摊开三组读数），覆盖率基线同批升到 103/116。

## Fixed

- `DataLocationOverview` 数据类别标题 `<h4>` → `<h3>`（h1→h2→h3 不跳级），修 `axe:heading-order` `section:nth-child(1) > h4`（13 屏，#6198，#6163 后渲染审计 `axe:heading-order` 归零）；视觉/`<section key>` 不变，补 `DataLocationOverview` level-3 用例。

## Changed

- 清理 `src/lib` 目录在 `exactOptionalPropertyTypes` 下的类型存量：本仓可选声明显式补 `| undefined`，调用点按需省略属性或条件展开 `undefined`，第三方 `RequestInit` 等类型不改依赖声明；运行时行为不变。

## Changed

- 清理 `src/components` 在 `exactOptionalPropertyTypes` 下的类型存量：本仓可选声明按需补 `| undefined`，第三方类型与库边界在调用点条件展开或省略，运行时行为不变。

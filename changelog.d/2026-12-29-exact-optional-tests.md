## Changed

- 清理测试目录在 `exactOptionalPropertyTypes` 下的类型存量：测试夹具自身可选声明按需补 `| undefined`，受生产窄可选类型或第三方类型约束的调用点改为条件展开或省略 `undefined`，运行时行为不变。

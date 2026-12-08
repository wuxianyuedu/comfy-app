## Fixed

- 开发检出里把一条**尚未封装对外参数**的磁盘工作流「存为官方版」时，`workflow.convertToOfficial` 非原子：先 `copyLocalWorkflowToOnline` 把官方 DB 行落库，再由 `saveBuiltinWorkflow` 校验固件并抛错 —— 抛错时官方行不回滚，留下「DB 有官方行、版本库却没有固件」的半态（正是该过程注释声称要避免的），用户重试还撞上「已存在同名官方版本」CONFLICT。现改为**写库前**按本地行做一次固件一致性预检：未封装就地以 `PRECONDITION_FAILED` 拒绝、零 DB 副作用，并把内部校验子句翻成「请先在『编辑对外参数』配置 模式 / 对外连线 / 模式默认值、关闭 caption 扩写 thinking」的可行动指引（#6298）。

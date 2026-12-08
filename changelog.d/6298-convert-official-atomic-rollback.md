## Fixed

- 开发检出里把一条磁盘工作流「存为官方版」时，`workflow.convertToOfficial` 非原子：先 `copyLocalWorkflowToOnline` 把官方 DB 行落库，再由 `saveBuiltinWorkflow` 校验固件并抛错 —— 抛错时官方行不回滚，留下「DB 里有官方行、版本库却没有固件」的半态（正是该过程注释声称要避免的），用户重试还撞上「已存在同名官方版本」CONFLICT。现让 `copyLocalWorkflowToOnline` 返回一个 `rollback` 闭包，`convertToOfficial` 在固件写回失败时调用它撤销上一步 DB 副作用（新建→删新行；覆盖→还原 twin 旧值 + 删覆盖前快照），再原样抛出 —— 不再留孤儿官方行（#6298）。

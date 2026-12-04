## Fixed

- 工作流库列表项不再显示文件名 / 修改时间 / 标识这三项低频信息，列表保持单行；同名工作流只留「同名 N」徽标提示有几份，这三项在点开工作流后的详情头部如实给出（完整路径仍可悬停查看）。回归：`WorkflowLibraryList.test.tsx` 断言列表行不再出现这三项，`WorkflowLibraryLayout.test.tsx` 断言详情里文件名 / 修改时间 / 标识齐全、在线行仍给稳定 id。

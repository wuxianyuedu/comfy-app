# 03. 项目画布（FR-CV）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.3 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

---

#### FR-CV-01 画布项目增删改查（先命名后创建，服务端镜像）

- 状态：已上线
- 需求：画布项目（`proj_*`）可创建 / 重命名 / 删除 / 切换；**新建先输入项目
  名称、确认后再创建**（名称必填，重名自动加 `_2/_3` 后缀），本地不再留
  「未命名」草稿项目（ISSUE #4765）；数据本地即时、服务端镜像（nodes / edges
  JSON）。项目列表（所有项目屏 / 侧栏）**只显示服务端已有的项目**，本地还没
  同步上去的行不再列出（新项目由「首次推送成功」事件带回列表）。
  项目**删除**有两个入口：「所有项目」屏的逐卡删除，与项目页左侧列表底部的
  「删除项目」（确认后本地与服务端一并删、该项目页签关闭回落首页）。
  项目**新建**入口只在「所有项目」屏与首页（#6390：侧栏「项目」分组里那条重复
  入口已撤）；「所有项目」屏的按钮与空态文案都叫「新建」、说明句不再把项目说成
  「画布项目」（项目里同时装画布、工坊内容、素材与成片）。
- 行为与验收：本地 store 是交互真值、服务端是持久真值；
  项目 id 客户端生成、服务端 upsert 不重发 id。
- 删除级联（#4737）：删项目 = 删掉它在库与盘上的全部痕迹——production
  （工坊内容面）、工坊会话、成片（含镜头与 `films/<id>.mp4`）、任务（含产物图
  与日志）及任务产物目录（`generated/<媒体类型>/<模型名>/<模式码>/<taskId>/`）一并清理，不留孤儿行；
  他人 / 不存在的项目一行不动、仍回 ok。删除确认弹窗明示该范围。
- 落点：`src/lib/project-canvas/canvas-store.ts`、
  `src/components/studio/panels/CreateProjectDialog.tsx`、
  `src/server/api/routers/project.ts`、
  `src/server/project/delete-project-cascade.ts`

#### FR-CV-02 生成单元节点（8 种 kind）

- 状态：已上线
- 需求：项目画布上的节点是生成单元：`image` / `video` / `script` /
  `agent` / `workflow` / `text` / `picture` / `movie`；产出直接是素材。
- 行为与验收：节点 id 由 `makeNodeId()` 生成（`n_*`）；类型判别看
  `data.kind`（ glossary §3 字段级判别）；节点可连成创作流程。
- 落点：`src/lib/project-canvas/canvas-types.ts`、
  `src/components/studio/canvas/ProjectCanvas.tsx`、
  `src/components/studio/project-canvas/`

#### FR-CV-03 子工作流节点（折叠 / 展开下钻）

- 状态：已上线
- 需求：画布上可放「一份可展开工作流」的节点：折叠态是卡片，展开态下钻。
- 行为与验收：折叠 / 展开不丢内部状态；展开态复用工作流编辑器画布
  （不是第二套渲染）。
- 落点：`src/components/studio/canvas/WorkflowSubgraphNode.tsx`、
  `SubgraphHeader.tsx`

#### FR-CV-04 服务端对账（索引并集 / 打开服务端项目先拉回本机）

- 状态：已上线
- 需求：侧栏项目列表 = 本地索引与服务端的并集；「服务端有、本机没有副本」
  的项目，打开时先拉回本机再落画布，不落闸门。
- 行为与验收：并集取数只有一个实现（侧栏与「所有项目」同一支）；
  拉回失败有可见出口。
- 落点：`src/components/studio/hooks/use-sidebar-projects.ts`、
  `use-open-server-project.ts`

#### FR-CV-05 从工作流库落到当前项目画布（入口已退役）

- 状态：**已退役**（入口已撤：工作流库详情的「导入画布」与整条 `pendingCanvasWorkflow` 载荷链已删）
- 需求：原「在工作流库点『导入画布』→ 该工作流作为节点落到当前项目画布」的
  入口已从详情头部移除，整条 `pendingCanvasWorkflow` 载荷链一并删除（不留零消费
  孤儿）。画布仍可通过右键菜单新建 workflow 节点、再从节点上选用工作流。
- 行为与验收：工作流库详情头部不再出现「导入画布」；页面侧不再有一次性
  pending 载荷跳转。画布自身的节点创建与工作流选择不受影响。

#### FR-CV-06 项目内资源库视图

- 状态：已上线
- 需求：项目内可管理本项目资源（素材 / 中间产物）。
- 行为与验收：资源库是项目页签之一（`library`），只在项目界面出现；
  内容与「产出」视图区分（资源是输入 / 中间态，产出是成品）。
- 落点：`src/components/studio/library/ResourceLibrary.tsx`

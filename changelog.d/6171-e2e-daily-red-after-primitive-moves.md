## Fixed

- 每日档全量 E2E 的四条红收尾（`run 47582449055`）—— 三条是两次基元/容器搬迁没同批带 E2E，
  一条是被前三条盖住的转圈宿主过期：
  - `/ui-kit` 的滚动锚取 `[data-document-scroll]`（#6108 把这一屏并进 `DocumentFrame` 时
    本页的 `data-slot="ui-kit-scroll"` 随节点一起没了）；
  - 日志行头级别按钮的提示改按 `Hint` 的形态取（#6117 把原生 `title=` 收进浮层），
    加宽/收缩按钮按可访问名取；
  - 加载态转圈的宿主换到同一出口仍在用的 `/ui-kit` 陈列面（#6103 把设置页首屏换成
    `SettingsLoadingSkeleton`，那条用例要的 spinner 已经不在那儿）；
  - `hoverHint` 等浮层**矩形落定**再断言：入场补间首帧 `top` 比落定后低 8px 左右，
    `toBeVisible()` 之后立刻量会读到假红（#3824 判据只是偶发，根因与条数无关）。
- `ui/hint` 的 `wrap` 锚点改 `display: contents`：它只是把 trigger 从按钮里挪出来的一层壳，
  带 `inline-flex` 时会在按钮内多出一份盒模型宽度（图标按钮的 padding / gap 全对不上）。
  另：`accessibleName` 档不再重复渲染提示正文（名字与提示各说一遍会被读屏器念两次）。
- 日志行头那排级别按钮的 `Hint` 挪进按钮内部（#6117 留下的形态问题）：原来包在外面，
  每个筛选格的直接父节点变成不带 `flex-1 basis-0` 的 span，五个按钮塌成内容宽、挤在行头
  左侧（#262 那批布局判据全红）。计数 chip 加 `data-slot="log-count-chip"` 给用例一个
  不依赖子节点次序的取点。

### 补：`wrap` 补 `wrapBox` 档（#6200，合入后 CI 暴露的回归）

- `ui/hint` 的 `wrap` 加了第二档 `wrapBox`。`display: contents` 的锚点**不生成盒子**，
  子节点自带的 `flex-1` / `basis-0` / `w-full` 在它身上不生效 —— 实测两处真实回归：
  节点底部那颗 `w-full` 的「用此工作流生成」收成内容宽（`WorkflowNodeParts.test.tsx`），
  `DetailControls` 的按钮组同理。判据：文件头「形态」第 3 条，回归用例
  `hint.test.tsx` 的「wrapBox 档」。

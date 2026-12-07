## Changed

- **工坊六个 stage 的容器外壳收敛到同一份 `StageShell`**（ISSUE #6139，#6108 评论 2 的未处置部分）：
  - 新增 `src/components/workshop/StageShell.tsx`：容器形态（`card`，缺省**不包卡**）+
    标题位（`title`，`u-title` 档）+ 计数位（`count`）在一处承重 —— 生图 stage 注释里那句
    「外层不再包卡、不再写第二份计数」从约定变成代码。六个 stage（剧本 / 角色 / 分镜 /
    生图 / 视频 / 成片）全部经它渲染，切 stage 不再因容器形态三套写法而跳变。
  - 宿主 `WorkshopStageBody.tsx` 里的三套容器字面量（无卡 `<div className="mt-4 min-w-0">`
    × 3、自包卡 `<section … rounded-2xl border p-5>` × 2）全部下线：
    - 角色 / 分镜 / 生图：改 `<StageShell>`（无卡，标题由段内组件自带 —— 角色设计 /
      分镜规划的 `<h3>` 本来就在那里）；
    - **视频**：撤掉自包卡与自写 `<h3>视频工具</h3>`，改 `<StageShell title="视频工具">`
      —— VideoStudio 自己没有段级标题，这一格由壳给；卡按约定不包；
    - **成片**：此前「有卡无题」，靠与视频「各写各的」对齐；现在同样走壳、不包卡，
      **标题补进壳的标题位**（`成片合成`）—— FinalComposer 没有段级标题，这一格由壳给，
      是显式决定而不是「忘了写」；
    - 剧本：内容包进 `<StageShell>`（段内的拖拽投放区与内容卡不变，那些是剧本自己的版面）。
  - 用例（`workshop-stage-shell.test.tsx`）：
    - 源码扫描钉「六个互斥 stage 分支全部渲染 `<StageShell`」（逐段锚点判，漏一段点名到段）；
    - 钉「容器字面量只活在 StageShell.tsx 一处」（宿主里再出现 `<div className="mt-4 min-w-0">`
      或旧的有卡 section 字面量即红；`StageFallback` 骨架与剧本页内的内容卡合法共用同档形状，
      不在射程）；
    - 钉「全屏剧本编辑器不套壳」（它替换整屏，不是阶段区的一段）；
    - 渲染判据：缺省无卡 / `card` 包卡 / 标题+计数同行（左标题右计数）/ 无标题不出 `<h3>`。

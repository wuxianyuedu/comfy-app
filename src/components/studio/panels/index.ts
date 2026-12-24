export { VideoQueueModal } from "../VideoQueueModal.tsx";
export type { VideoQueueModalProps } from "../VideoQueueModal.tsx";

export { HomePage } from "./HomePage";
export type { HomePageProps, RecentProject } from "./HomePage";

/* ── 壳层（规范 §12.1 的目录树 / §12.2 的 barrel 示例里一直写着这两个名字，
 *    本轮才真正落地）── */
export { AppShell } from "../shell/AppShell.tsx";
export type { AppShellProps } from "../shell/AppShell.tsx";
export { TopBar } from "./TopBar";
export type { TopBarProps } from "./TopBar";
export { CommandPalette } from "../shell/CommandPalette.tsx";
export type { CommandPaletteProps } from "../shell/CommandPalette.tsx";
/* 视图枚举的权威来源是 `NavItems`（`WorkspaceNav` 退役后不再有第二个入口）。 */
export type { WorkspaceView } from "./NavItems";

export { WorksGallery } from "../shell/WorksGallery.tsx";
export { ProjectOutputs } from "../canvas/ProjectOutputs.tsx";

/* 资源库：素材管理从工坊右栏的计数卡提成项目页签（与本文件同层的一级视图）。 */
export { ResourceLibrary } from "../library/ResourceLibrary.tsx";

export { ModelLibrary } from "../models/ModelLibrary.tsx";

export { WorkflowLibrary } from "../workflow-library/WorkflowLibrary.tsx";

/* ── 三个带重依赖的一级视图：**刻意不从本 barrel 转出** ───────────────────
 * `WorkflowCanvasEditor` / `FilmStudio` / `ProjectCanvas` 都吃 `@xyflow/react`；一旦在此转出，任何**静态** import 本 barrel 的模块都会把画布引擎拖进静态图 —— 入口 `src/app/workspace/page.tsx` 正是静态 import 它取 `HomePage` / `AppShell`。
 * 实测（`node scripts/gates/check-barrel-heavy-deps.cjs`）：转出这三个时静态可达图有 38 个模块依赖 `@xyflow/react`，改走深路径 + `dynamic()` 后只剩 1 个（只借一个 `Edge` 类型）；消费方一律写深路径，由该脚本（规范 §12.19）守着 —— 在入口补一层 `dynamic()` 不算修好，静态边还在。 */

/* 项目主页（进入项目后的落点）：状态总览 + AI 自主成片操纵台。
 * 走自己的 barrel（`project-home/index.ts`）—— 它与 `ProjectCanvas` 一样是
 * 一级视图，视图内部还有状态卡子件，收在目录里比平铺在 studio/ 好找。 */
export { ProjectHomePage } from "../project-home";
export type { ProjectHomePageProps } from "../project-home";

export { HistoryList } from "../history/HistoryList.tsx";

export { ToastProvider, useToast } from "./ToastProvider";
export type { ToastItem } from "./ToastProvider";

export {
  AuroraBackground,
  AuroraBackdrop,
  AuroraBackgroundHost,
} from "~/components/ui/aurora-background";

export { BrowserStatusBar } from "./BrowserStatusBar";

export { LogProvider, useLogPanel } from "../logs/LogProvider.tsx";
export { LogPanel } from "../logs/LogPanel.tsx";

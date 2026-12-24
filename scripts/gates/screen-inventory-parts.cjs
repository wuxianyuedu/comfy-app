/**
 * @typedef {object} Screen
 * @property {string} id
 * @property {string} label
 * @property {"view" | "section" | "surface"} kind
 * @property {string | null} entry 入口文件（相对仓库根，正斜杠）
 * @property {string[]} files 该屏的文件集
 */

/**
 * 不在导航里、但**确实是一屏界面**的那些：应用外壳、命令面板、消息中心面板、反馈弹窗、
 * 日志面板、镜头评审弹窗、视频队列弹窗。
 *
 * 这批没有代码侧的单一出处（它们由各处的「打开」动作唤起，不在 `WorkspaceView` 里），
 * 所以在这里逐条声明 —— 声明面本身由本文件的存在性检查守着：
 * **文件不在了 ⇒ 清单漂移**，报出来而不是静默少一屏。
 *
 * @type {ReadonlyArray<{ id: string, label: string, files: readonly string[] }>}
 */
const EXTRA_SURFACES = [
  {
    id: "shell",
    label: "应用外壳（侧栏 / 顶栏 / 页签条）",
    files: [
      "src/components/studio/shell/AppShell.tsx",
      "src/components/studio/panels/TopBar.tsx",
      "src/components/studio/shell/ShellTabs.tsx",
      "src/components/studio/panels/SidebarBrand.tsx",
      "src/components/studio/shell/TitleBar.tsx",
      "src/components/studio/panels/WindowTitleBar.tsx",
    ],
  },
  {
    id: "command-palette",
    label: "命令面板",
    files: ["src/components/studio/shell/CommandPalette.tsx"],
  },
  {
    id: "message-center",
    label: "消息中心面板",
    files: ["src/components/message-center/MessageCenterPanel.tsx"],
  },
  {
    id: "feedback",
    label: "反馈弹窗",
    files: ["src/components/feedback/FeedbackDialog.tsx"],
  },
  {
    id: "logs",
    label: "日志面板",
    files: ["src/components/studio/logs/LogPanel.tsx"],
  },
  {
    id: "agent-review",
    label: "镜头评审弹窗",
    files: ["src/components/agent-run/ShotReviewDialog.tsx"],
  },
  {
    id: "video-queue",
    label: "视频队列弹窗",
    files: ["src/components/studio/VideoQueueModal.tsx"],
  },
  {
    id: "project-gate",
    label: "项目入口闸",
    files: ["src/components/studio/canvas/ProjectGate.tsx"],
  },
];

module.exports = { EXTRA_SURFACES };

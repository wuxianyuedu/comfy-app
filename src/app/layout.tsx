import "~/app/globals.css";

import { CSPProvider } from "@base-ui/react/csp-provider";
import type { Metadata } from "next";
import { Geist } from "next/font/google";
import { headers } from "next/headers";
import { connection } from "next/server";

import { TRPCReactProvider } from "~/trpc/react";
import { LaunchLoadingStubCleaner } from "~/app/LaunchLoadingStubCleaner";
import { TooltipProvider } from "~/components/ui/tooltip";
import { Toaster } from "~/components/ui/sonner";
import { ThemeProvider } from "~/app/ThemeProvider";
import { LogProvider } from "~/components/studio/logs/LogProvider";
import { LogPanel } from "~/components/studio/logs/LogPanel";
import { ToastProvider } from "~/components/studio/panels/ToastProvider";
import { BrowserStatusBar } from "~/components/studio/panels/BrowserStatusBar";
import { AppRuntimeProvider } from "~/components/studio/panels/AppRuntimeContext";
import { QueueFloatingPanel } from "~/components/studio/queue/QueueFloatingPanel";
import { UpdateCheckProvider } from "~/components/update-check/UpdateCheckProvider";
import { CodeUpdateWatcher } from "~/components/code-update/CodeUpdateWatcher";
import { AppearanceBootstrap } from "~/components/AppearanceBootstrap";
import { AppContextMenu } from "~/components/app-context-menu/AppContextMenu";
import { MessageCenterPanel } from "~/components/message-center/MessageCenterPanel";
import { AiRunGlobalPoller } from "~/components/agent-run/AiRunGlobalPoller";
import { AiRunIndicator } from "~/components/agent-run/AiRunIndicator";
import { ExitConfirmGuard } from "~/components/exit-confirm/ExitConfirmGuard";

/**
 * 根元数据。可见面：桌面壳窗口标题由壳侧设定（`src-tauri/src/lib.rs`）、页签行不读 `document.title`，真正取到它的是浏览器形态（页签文字、书签/历史名）。
 * 用 `template` 收口品牌，子路由只声明自己那段。刻意不补 `viewport.themeColor`：桌面壳无原生装饰，底色由壳侧 `backgroundColor` 决定，给了也没人消费。
 */
export const metadata: Metadata = {
  title: { default: "Comfy-APP", template: "%s · Comfy-APP" },
  description: "基于 ComfyUI 的本地 AI 创作桌面应用",
  icons: [{ rel: "icon", url: "/favicon.ico" }],
};

const geist = Geist({
  subsets: ["latin"],
  variable: "--font-geist-sans",
});

const RootLayout = async ({ children }: Readonly<{ children: React.ReactNode }>) => {
  /* nonce 版 CSP 要求页面逐请求动态渲染：静态预渲染页没有请求头，
   * Next 不会把 proxy 的 nonce 写进 script 标签，strict-dynamic 会把全部脚本拦掉。
   * 根布局等一次连接，所有子路由都按请求现渲染，nonce 才能随响应生成。 */
  await connection();
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    /* suppressHydrationWarning：主题 class 由 next-themes 内联脚本在首帧前
     * 依据 localStorage 写入，需跳过 SSR 与客户端对 <html> 属性的水合告警。 */
    <html className={geist.variable} lang="zh-CN" suppressHydrationWarning>
      <body className="font-sans antialiased">
        {/* 外观偏好（圆角 / 标题字阶）改的是全局 CSS 变量，必须在任何路由下都成立，
            所以引导挂在根布局而不是设置页内部。 */}
        <AppearanceBootstrap />
        {/* Base UI 组件（如 edge 对齐的 Slider）会在 SSR HTML 里输出水合前的内联初始化脚本，
            不经过 Next 的话这些脚本没有 nonce、会被 strict-dynamic CSP 拦截（ISSUE 7654）。 */}
        <CSPProvider nonce={nonce}>
          <ThemeProvider {...(nonce === undefined ? {} : { nonce })}>
            <TooltipProvider>
              <TRPCReactProvider>
                {/* 底部状态栏/日志面板全局常驻：所有路由（含设置页）都可见，
                  贴底内容需自行预留 24px（pb-6），不再逐页补挂 */}
                <LogProvider>
                  <ToastProvider>
                    {/* 启动期占位的收尾：壳在应用首帧之前注入它（浏览器空白页 / Edge
                      错误页都不能露给用户），应用挂载时连同它的重贴定时器一起收掉 */}
                    <LaunchLoadingStubCleaner />
                    {/* 应用内右键菜单：样式与 WebView2 默认菜单同款（ISSUE 4132），
                      画布等已自处理右键的表面尊重原处理 */}
                    <AppContextMenu />
                    {/* 「这个进程是开发检出还是分发产物」的读侧（ISSUE 5879）。
                      挂在这里而不是只挂在 `<BrowserStatusBar>` 里：那个组件是**兄弟**
                      节点，它给的 Provider 覆盖不到 `{children}`。值为 `null` 时消费方
                      按「分发产物」处理，探活答过之后由状态栏写回。 */}
                    <AppRuntimeProvider>
                      {children}
                      <BrowserStatusBar />
                    </AppRuntimeProvider>
                    <LogPanel />
                    <QueueFloatingPanel />
                    {/* 消息中心全屏面板：由状态栏铃铛按钮切换 open；空态时不渲染 */}
                    <MessageCenterPanel />
                    {/* 运行期「本地更新需重启」检测：轮询 + Ctrl+Shift+U 手动，
                      挂一次即可，自身渲染空节点、用应用内 toast 提示 */}
                    <UpdateCheckProvider />
                    {/* 运行期「页面还跑着上一版代码」检测：长开窗口 + 拉新代码时，
                      已挂载组件里的旧实例会与新模块错位（表现为某个功能静默失效，
                      或整块画布被打成错误页）。这里观测构建标识变化，真发生时用
                      应用内通知把「重载一次即恢复」讲清楚（toast + 消息中心留底）。 */}
                    <CodeUpdateWatcher />
                    {/* AI 通过 CLI/MCP 发起 run 时，全局轮询发现并展示当前动作/来源。 */}
                    <AiRunGlobalPoller />
                    <AiRunIndicator />
                    {/* 退出前确认：把在跑任务数报给 Desktop 壳，并在壳
                      拦下「关主窗 / 托盘退出」时弹确认框。没在跑任务时什么都不弹。 */}
                    <ExitConfirmGuard />
                  </ToastProvider>
                </LogProvider>
              </TRPCReactProvider>
              <Toaster />
            </TooltipProvider>
          </ThemeProvider>
        </CSPProvider>
      </body>
    </html>
  );
};
export default RootLayout;

// @vitest-environment jsdom
/**
 * 回归护栏：启动页日志面板「全部 / 每份一份」的切换（ISSUE #6084）。
 *
 * 现场：用户点「查看日志」后，五份日志（编排 / 错误输出 / 壳 / 服务输出 / 壳侧
 * 编排链路）全挤在同一屏里，想单独看某一份只能自己在一屏里找段头。诉求是
 * 「加上切换按钮，每个日志单独一个界面，还有一个全部按钮」。
 *
 * 切分的判据**只有段头里的 `[#id]`**：壳侧 `render_launch_log_section` 写它、
 * `get_launch_log_section` 也按它取段。页面不解析标题文案、不自己编 id ——
 * 这条一旦被改成「按段名切」，改一次段名就是一次静默错屏。
 *
 * 用例在 jsdom 里**真跑内联 `<script>`**（与 splash-log-scroll-follow 同一装载
 * 方式）：壳 IPC 一律不可用，日志正文由用例直接喂给页面自己的整读入口。
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { isRecord } from "~/lib/is-record";

const ROOT = process.cwd();
/** 用例读**内嵌进壳的那一份**（窗口会加载的名字），与 splash-log-scroll-follow 同源。 */
const PAGE_REL = "src-tauri/splash-assets/index.html";
const PAGE_HTML = fs.readFileSync(path.join(ROOT, PAGE_REL), "utf8");

function pageScript(html: string): string {
  const match = /<script>(?<body>[\s\S]*?)<\/script>/i.exec(html);
  const body = match?.groups?.body ?? "";
  if (body === "") {
    throw new Error(`${PAGE_REL} 里找不到内联 <script>`);
  }
  return body;
}

/** 页面脚本交出的那几件事（本组用例的读法，不是实现）。 */
type SplashLogTabs = {
  selectLogSection: (id: string) => void;
  showLog: (text: string) => void;
};

function isSplashLogTabs(value: unknown): value is SplashLogTabs {
  return (
    isRecord(value) &&
    typeof value.showLog === "function" &&
    typeof value.selectLogSection === "function"
  );
}

/** 与壳侧 `collect_launch_log` 拼出来的面板文本同形：每段一个 `─ 标题 [#id] ─` 段头。 */
const PANEL_TEXT = [
  "─ 启动编排日志（dev-launcher-2026.log） [#launcher] ─",
  "[2026-12-05 17:49:39] [INFO] 编排第一行",
  "",
  "─ 壳日志（log/current/shell/shell.log） [#shell] ─",
  "[2026-12-05 17:49:05] [INFO] 壳第一行",
  "",
  "─ 服务输出（Next.js stdout） [#nextjs-stdout] ─",
  "▲ Next.js 16.4.6",
  "✓ Ready in 3.4s",
].join("\n");

function bootSplash(): SplashLogTabs {
  document.documentElement.innerHTML = PAGE_HTML;
  Object.defineProperty(window, "setInterval", { configurable: true, value: () => 0 });
  Object.defineProperty(window, "setTimeout", { configurable: true, value: () => 0 });
  window.console.warn = (): void => {
    /* 故意清空：壳 IPC 与网络在用例里都不可用，页面各喊一嗓子与本组无关。 */
  };
  window.fetch = () => Promise.reject(new Error("网络在用例里不可用"));

  const evaluated: unknown = window.eval(
    `${pageScript(PAGE_HTML)}\n;({ showLog, selectLogSection })`,
  );
  if (!isSplashLogTabs(evaluated)) {
    throw new Error("启动页脚本没有交出 showLog / selectLogSection —— 内联脚本被改了？");
  }
  return evaluated;
}

function openPanel(): void {
  document
    .getElementById("log-btn")!
    .dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
}

function tabLabels(): string[] {
  return [...document.querySelectorAll("#log-tabs .log-tab")].map((el) => el.textContent ?? "");
}

function clickTab(label: string): void {
  const button = [...document.querySelectorAll("#log-tabs .log-tab")].find(
    (el) => el.textContent === label,
  );
  if (!button) {
    throw new Error(`没有「${label}」这个切换按钮，现有：${tabLabels().join("、")}`);
  }
  button.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
}

function logText(): string {
  return document.getElementById("log-pre")?.textContent ?? "";
}

describe("启动页日志面板：全部 + 每份单独一屏（ISSUE #6084）", () => {
  it("三份日志在场时长出「全部」+ 每份一条按钮", () => {
    const splash = bootSplash();
    openPanel();
    splash.showLog(PANEL_TEXT);
    expect(tabLabels()).toEqual([
      "全部",
      "启动编排日志（dev-launcher-2026.log）",
      "壳日志（log/current/shell/shell.log）",
      "服务输出（Next.js stdout）",
    ]);
    // 首帧就是「全部」那一屏：三段正文都在
    expect(logText()).toContain("编排第一行");
    expect(logText()).toContain("壳第一行");
    expect(logText()).toContain("Ready in 3.4s");
  });

  it("点某一份 → 只剩那一份的正文，且该按钮标成选中", () => {
    const splash = bootSplash();
    openPanel();
    splash.showLog(PANEL_TEXT);
    clickTab("壳日志（log/current/shell/shell.log）");
    expect(logText()).toContain("壳第一行");
    expect(logText()).not.toContain("编排第一行");
    expect(logText()).not.toContain("Ready in 3.4s");
    const selected = [...document.querySelectorAll('#log-tabs [aria-selected="true"]')];
    expect(selected).toHaveLength(1);
    expect(selected[0]?.textContent).toBe("壳日志（log/current/shell/shell.log）");
  });

  it("点「全部」→ 回到五段全集（不需要重新读一遍日志）", () => {
    const splash = bootSplash();
    openPanel();
    splash.showLog(PANEL_TEXT);
    clickTab("服务输出（Next.js stdout）");
    expect(logText()).not.toContain("编排第一行");
    clickTab("全部");
    expect(logText()).toContain("编排第一行");
    expect(logText()).toContain("壳第一行");
    expect(logText()).toContain("Ready in 3.4s");
  });

  it("只有一份日志时不画按钮（切了个寂寞不算功能）", () => {
    const splash = bootSplash();
    openPanel();
    splash.showLog("─ 启动编排日志（dev-launcher.log） [#launcher] ─\n[INFO] 唯一一行");
    expect(tabLabels()).toEqual([]);
    expect(logText()).toContain("唯一一行");
  });

  it("正在看的那一份这一轮没了 → 回到「全部」，不留空屏", () => {
    const splash = bootSplash();
    openPanel();
    splash.showLog(PANEL_TEXT);
    clickTab("壳日志（log/current/shell/shell.log）");
    // 下一轮整读里没有壳日志了（换了一次运行 / 文件被归档）
    splash.showLog(
      [
        "─ 启动编排日志（dev-launcher-2026.log） [#launcher] ─",
        "[INFO] 编排还在",
        "",
        "─ 服务输出（Next.js stdout） [#nextjs-stdout] ─",
        "✓ Ready in 3.4s",
      ].join("\n"),
    );
    expect(logText(), "不该停在只有一屏空白上").toContain("编排还在");
    expect(tabLabels()).not.toContain("壳日志（log/current/shell/shell.log）");
  });

  it("段头前的说明（读不到日志时的指路）在单看某一份时仍然留在屏幕上", () => {
    const splash = bootSplash();
    openPanel();
    splash.showLog(
      ["（面板暂时读不到日志。）", "  1) 壳侧编排链路：D:/x/shell-launch.log", "", PANEL_TEXT].join(
        "\n",
      ),
    );
    // 说明行在第一个段头之前 ⇒ 它跟着「全部」一起出现
    expect(logText()).toContain("面板暂时读不到日志");
    clickTab("服务输出（Next.js stdout）");
    // 单看某一份时，那句「现在看哪里」不再挡在正文前面
    expect(logText()).not.toContain("面板暂时读不到日志");
  });

  it("按钮词表来自段头 id，不回落到「按段名猜」", () => {
    // 换一套完全不同的段名，只要 `[#id]` 在，按钮就跟着出现
    const splash = bootSplash();
    openPanel();
    splash.showLog(
      ["─ 甲日志 [#alpha] ─", "alpha 正文", "", "─ 乙日志 [#beta] ─", "beta 正文"].join("\n"),
    );
    expect(tabLabels()).toEqual(["全部", "甲日志", "乙日志"]);
    clickTab("乙日志");
    expect(logText()).toContain("beta 正文");
    expect(logText()).not.toContain("alpha 正文");
  });
});

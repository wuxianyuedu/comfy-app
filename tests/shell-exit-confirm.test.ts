// 退出前二次确认的源码形态判据。
//
// 行为单测在 `src-tauri/src/lib.rs` 的 `exit_guard_tests`（状态机）与前端
// `src/lib/shell/exit-guard*.test.ts` / `src/components/exit-confirm/ExitConfirmGuard.test.tsx`；
// 这里钉住「判据接在哪两处退出入口上」「跨语言契约两边字面量一致」「权限与清单登记齐全」——
// 这些漏一处就会静默失效（例如漏登 capabilities = 前端调用被 Tauri 拒、弹框永远不出来）。
//
// 口径见 `docs/standards/launch-and-build.md` §1.9。

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const rust = readFileSync(join(ROOT, "src-tauri", "src", "lib.rs"), "utf8");
const buildRs = readFileSync(join(ROOT, "src-tauri", "build.rs"), "utf8");
const defaultCaps = readFileSync(join(ROOT, "src-tauri", "capabilities", "default.json"), "utf8");
const remoteCaps = readFileSync(join(ROOT, "src-tauri", "capabilities", "remote.json"), "utf8");

const EXIT_COMMANDS = [
  "report_active_tasks",
  "ack_exit_confirm",
  "confirm_exit",
  "cancel_exit",
] as const;
const EXIT_EVENT = "shell:exit-confirm-requested";

describe("退出前二次确认：壳侧接线", () => {
  it("主窗 CloseRequested 分支：closeKeepTray 之后按在跑任务拦下（prevent_close），不是无条件退出", () => {
    const start = rust.indexOf("tauri::WindowEvent::CloseRequested { api, .. } = event");
    expect(start).toBeGreaterThan(-1);
    const branch = rust.slice(start, rust.indexOf(".on_window_event", start) + 400);
    const trayHide = branch.indexOf("if close_keep_tray_enabled(&root)");
    const guard = branch.indexOf('intercept_exit_for_running_tasks(&app_handle, "window-close")');
    const prevent = branch.indexOf("api.prevent_close();", guard);
    expect(trayHide).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(trayHide);
    expect(prevent).toBeGreaterThan(guard);
  });

  it("托盘「退出」走同一条判据，不再无条件 app.exit(0)", () => {
    const start = rust.indexOf('"quit" if');
    expect(start).toBeGreaterThan(-1);
    const branch = rust.slice(start, rust.indexOf("_ => {}", start));
    const guard = branch.indexOf('intercept_exit_for_running_tasks(app, "tray-quit")');
    const exit = branch.indexOf("app.exit(0)");
    expect(guard).toBeGreaterThan(-1);
    expect(exit).toBeGreaterThan(guard);
  });

  it("lib.rs 留下口径注释：只在有在跑任务时确认，没任务保持原语义", () => {
    expect(rust).toContain("退出前二次确认");
    expect(rust).toContain("有在跑任务时拦下");
    expect(rust).toContain("不许把「关窗」变成「关不掉」");
  });

  it("回声超时 2 秒（页面挂了不许把关窗变成关不掉）", () => {
    expect(rust).toContain("const EXIT_CONFIRM_ACK_TIMEOUT: Duration = Duration::from_secs(2);");
    expect(rust).toContain("EXIT_CONFIRM_ACK_TIMEOUT.as_millis()");
  });

  it("事件名跨语言字面量一致（Rust 常量 = 前端客户端常量）", () => {
    expect(rust).toContain(`const EXIT_CONFIRM_EVENT: &str = "${EXIT_EVENT}";`);
    const client = readFileSync(join(ROOT, "src", "lib", "shell", "exit-guard-client.ts"), "utf8");
    expect(client).toContain(`EXIT_CONFIRM_REQUESTED_EVENT = "${EXIT_EVENT}"`);
  });

  it("四个命令都注册进 generate_handler，且权限清单与 AppManifest 同步登记", () => {
    const handler = rust.slice(
      rust.indexOf("tauri::generate_handler!["),
      rust.indexOf(".setup(move |app|"),
    );
    for (const command of EXIT_COMMANDS) {
      expect(handler).toContain(command);
      expect(buildRs).toContain(`"${command}"`);
      expect(defaultCaps).toContain(`allow-${command.replaceAll("_", "-")}`);
      expect(remoteCaps).toContain(`allow-${command.replaceAll("_", "-")}`);
    }
  });

  it("根布局常驻挂载退出确认守卫（所有路由都在场）", () => {
    const layout = readFileSync(join(ROOT, "src", "app", "layout.tsx"), "utf8");
    expect(layout).toContain('from "~/components/exit-confirm/ExitConfirmGuard"');
    expect(layout).toContain("<ExitConfirmGuard />");
  });
});

/**
 * 独立工具台 · 启动参数解析（ISSUE #6293）。
 *
 * 抽成纯函数是为了让「双击入口传了什么」有可测的契约：服务端本身一被 import 就
 * `listen`，不能进单测；参数解析放这里，`server.ts` 与用例共用同一份实现。
 *
 * 约定：
 * - `--port <n>`：固定端口；缺省 / 非法值 = 0（由系统分配）。
 * - `--open`：监听成功后用系统默认浏览器打开打印出来的地址；缺省 = 只打印 URL。
 */
export type ToolboxOptions = {
  open: boolean;
  port: number;
};

/** 解析 `process.argv.slice(2)` 形态的参数。 */
export function parseToolboxArgs(argv: Array<string>): ToolboxOptions {
  const at = argv.indexOf("--port");
  let port = 0;
  if (at !== -1) {
    const value = Number.parseInt(argv[at + 1] ?? "", 10);
    if (Number.isInteger(value) && value > 0 && value < 65_536) {
      port = value;
    }
  }
  return { open: argv.includes("--open"), port };
}

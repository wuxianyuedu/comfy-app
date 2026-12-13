/**
 * tests/helpers/quiet-console.ts —— 把「故意让它抛」的夹具留下的 console 输出收起来。
 *
 * 为什么要有这一格：本仓有一批**故意报错**的夹具（`ErrorBoundary` 接住的那一类：分块失败、
 * 业务错误）。渲染时 React 与 `ErrorBoundary.componentDidCatch` 会各自往 stderr 打一段 ——
 * 那是**现场**、不是缺陷，但它和真错误在日志里长得一样：`固定结构用例` 的「命中行」第一条
 * 就曾经是夹具里的 `Error: 数据库表不存在`（ISSUE #6500）。
 *
 * 所以这里是**收起来 + 交给调用方断言**，不是「吞掉」：
 *
 * · 收集到的条目原样返回，调用方拿它判「这堆噪声是不是都来自**声明过**错误态的故事/用例」；
 * · `mockRestore` 放在 `finally`，异常路径也不会把 console 留在被劫持的状态。
 *
 * 形态沿用仓里既有的那一种（`vi.spyOn(console, …)`，599 份用例都这么写）：spy 的
 * `mockRestore` 是这条思路唯一的还原口，自己换 `console.error` 既多一处要维护的还原，
 * 也会被评估尺判成 `no-console`。
 *
 * 只该出现在这一类夹具周围（渲染期真抛 / 故意打的错误日志）。别拿它给普通 `console.log`
 * 收尾 —— 那会把「谁在打日志」变得看不出来。
 */
import { vi } from "vitest";

/** 收集到的 console 条目（已按 console 的入参拼成一行文本）。 */
export type CapturedConsole = { errors: Array<string>; warnings: Array<string> };

/** `console` 的入参是任意值；拼成一行时把 Error 收成 `Name: message`，别打印整棵对象。 */
function formatConsoleArg(arg: unknown): string {
  if (typeof arg === "string") {
    return arg;
  }
  if (arg instanceof Error) {
    return `${arg.name}: ${arg.message}`;
  }
  try {
    /* `JSON.stringify` 的返回类型钉的是 `string`，但 `undefined` / 函数入参在运行时回
     * `undefined` —— 标成 `unknown` 再判，既挡住类型层那句「这个条件没必要」，也把这条
     * 运行时事实写在能看见的地方（直接写 `?? String(arg)` 会被判成空转）。 */
    const json: unknown = JSON.stringify(arg);
    return typeof json === "string" ? json : String(arg);
  } catch {
    return String(arg);
  }
}

function formatConsoleArgs(args: Array<unknown>): string {
  return args.map((arg) => formatConsoleArg(arg)).join(" ");
}

function collector(sink: Array<string>): (...args: Array<unknown>) => void {
  return (...args: Array<unknown>) => {
    sink.push(formatConsoleArgs(args));
  };
}

/**
 * 在 `run` 执行期间把 `console.error` / `console.warn` 收进内存，返回它的返回值与收集结果。
 *
 * 同步 / 异步都吃（`run` 可以返回 Promise）：a11y 那条用例是「渲染 → await axe.run」的形状。
 */
export async function captureConsole<T>(
  run: () => T | Promise<T>,
): Promise<{ captured: CapturedConsole; value: T }> {
  const captured: CapturedConsole = { errors: [], warnings: [] };
  const errorSpy = vi.spyOn(console, "error").mockImplementation(collector(captured.errors));
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(collector(captured.warnings));
  try {
    const value = await run();
    return { captured, value };
  } finally {
    errorSpy.mockRestore();
    warnSpy.mockRestore();
  }
}

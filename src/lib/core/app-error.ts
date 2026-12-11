/**
 * `app-error.ts` — 应用级错误的**基类**（规范 10 §10.9）。
 *
 * 从 `errors.ts` 按 `max-classes-per-file`（ISSUE #6444）拆出：错误体系的整体说明（为什么
 * 需要统一错误类型、与 tRPC 的分工）与信封函数都留在入口 `errors.ts`。
 */

/** 所有应用错误的基类，携带稳定的 `code` 与目标 HTTP 状态。 */
export class AppError extends Error {
  /** 稳定、可读的错误码（如 `"validation.required"`），前端据此做分支。 */
  public readonly code: string;
  /** 对应的 HTTP 状态码。 */
  public readonly httpStatus: number;
  /** 可选的结构化附加信息（字段级错误等），仅用于日志/调试前端提示。 */
  public readonly details?: unknown;

  constructor(message: string, code = "internal", httpStatus = 500, details?: unknown) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
    // 修复原型链（extends 内置 Error 时 ES5 目标下的已知坑）
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

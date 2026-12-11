/**
 * `not-found-error.ts` — 应用级错误体系的一个子类（规范 10 §10.9）。
 *
 * 从 `errors.ts` 按 `max-classes-per-file`（ISSUE #6444）拆出：一个文件一个类，公共入口
 * `errors.ts` 只做 re-export，调用方的 import 路径不变。
 */
import { AppError } from "./app-error";

/** 资源不存在 → 404。 */
export class NotFoundError extends AppError {
  constructor(message = "资源不存在", code = "not_found", details?: unknown) {
    super(message, code, 404, details);
  }
}

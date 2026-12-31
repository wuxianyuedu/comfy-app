/* ── 进程秒退时从输出里识别「真正缺失的依赖」──────────────────────────
 * 纯判据（无 IO、无 React），从 `lifecycle-derive.ts` 拆出（存量超长文件
 * 不得增长）。对外仍由 `lifecycle-derive` 再导出，既有调用方与测试的
 * import 路径不变。
 */

/** ComfyUI 新版 `comfy_kitchen` 启动时会逐个探测可选加速后端（triton /
 *  ascend / hip），把「不可用」写进 `[INFO] Found ... backend ...` 行的
 *  `unavailable_reason` 字段里，例如：
 *    [INFO] Found comfy_kitchen backend triton: {'available': False,
 *      'disabled': True, 'unavailable_reason': "ImportError: No module named 'triton'", ...}
 *  这是**正常的可选降级探测**（eager / cuda 后端仍可用，ComfyUI 会继续正常
 *  启动），不是致命缺依赖；若被当成 `ModuleNotFoundError` 报给用户，会把人
 *  引向「装 triton」的错误方向。因此先排除这类探测行，再从余下输出里提取
 *  真正的 `No module named 'X'`。 */
const OPTIONAL_BACKEND_PROBE_PATTERN = /Found\s+\S+\s+backend\b|unavailable_reason/i;

/** 从输出里提取进程秒退真正缺失的模块名；可选后端探测行不算。 */
export function extractMissingModule(outputLines: Array<string>): string | null {
  for (const line of outputLines) {
    if (OPTIONAL_BACKEND_PROBE_PATTERN.test(line)) {
      continue;
    }
    const m = /No module named '(?<module>[^']+)'/.exec(line);
    const moduleName = m?.groups?.["module"];
    if (moduleName !== undefined && moduleName !== "") {
      return moduleName;
    }
  }
  return null;
}

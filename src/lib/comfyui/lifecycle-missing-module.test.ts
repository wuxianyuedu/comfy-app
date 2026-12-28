/* `extractMissingModule` 及其消费者（buildEarlyExitDetail / diagnoseComfyStartupFailure）
 * 对 `comfy_kitchen` 可选后端探测行的行为契约。从 `lifecycle-derive.test.ts`
 * 拆出（存量超长测试文件不得增长）。 */
import { describe, expect, it } from "vitest";

import { buildEarlyExitDetail, diagnoseComfyStartupFailure } from "./lifecycle-derive";
import { extractMissingModule } from "./lifecycle-missing-module";

/* ComfyUI 新版 comfy_kitchen 的可选后端探测 INFO 行（实测原文）：
 * triton / torch_npu 不可用是正常降级，eager / cuda 后端仍可用，进程并未崩溃。 */
const OPTIONAL_BACKEND_PROBE_LINES = [
  "[INFO] Found comfy_kitchen backend triton: {'available': False, 'disabled': True, 'unavailable_reason': \"ImportError: No module named 'triton'\", 'capabilities': []}",
  "[INFO] Found comfy_kitchen backend ascend: {'available': False, 'disabled': False, 'unavailable_reason': \"torch-npu is not installed: No module named 'torch_npu'\", 'capabilities': []}",
];

describe("extractMissingModule — 可选后端探测行不误报", () => {
  it("comfy_kitchen 可选后端的 No module named 探测行 → null", () => {
    expect(extractMissingModule(OPTIONAL_BACKEND_PROBE_LINES)).toBeNull();
  });

  it("buildEarlyExitDetail 对探测行退回通用提示，不提「缺依赖」", () => {
    const detail = buildEarlyExitDetail(OPTIONAL_BACKEND_PROBE_LINES);
    expect(detail).not.toContain("No module named");
    expect(detail).toContain("启动后立即退出");
  });

  it("diagnoseComfyStartupFailure 对探测行不误报「缺 triton」", () => {
    expect(
      diagnoseComfyStartupFailure([
        ...OPTIONAL_BACKEND_PROBE_LINES,
        "[INFO] Using pytorch attention",
      ]),
    ).toBeNull();
  });

  it("可选后端探测行与真实 ModuleNotFoundError 同在时仍认出真缺依赖", () => {
    const diag = diagnoseComfyStartupFailure([
      ...OPTIONAL_BACKEND_PROBE_LINES,
      "Traceback (most recent call last):",
      "ModuleNotFoundError: No module named 'safetensors'",
    ]);
    expect(diag).toContain("No module named 'safetensors'");
    expect(diag).not.toContain("triton");
  });
});

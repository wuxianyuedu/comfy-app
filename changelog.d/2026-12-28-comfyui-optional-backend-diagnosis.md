## Fixed

- ComfyUI 启动失败诊断不再把 `comfy_kitchen` 的可选后端探测 INFO 行误报成「解释器缺少依赖（No module named 'triton'）」：这类行里 `unavailable_reason` 带的 `ImportError`/`No module named 'triton'`/`'torch_npu'` 是正常降级探测（eager/cuda 后端仍可用、ComfyUI 继续启动），此前 `extractMissingModule` 全文正则会命中它，强退后保活进程判死时把用户引向「装 triton」的错误方向。现排除 `Found … backend …` / `unavailable_reason` 探测行后再提取真正的 `ModuleNotFoundError`，`src/lib/comfyui/lifecycle-derive.test.ts` 补复现用例锁住该判据。

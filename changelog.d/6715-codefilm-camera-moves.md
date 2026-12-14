## Added

- **代码成片 · 运镜模板（P4-D / L3 第一片）**：合同 `shots[].cameraSpec.move = { moveRef, params, duration }`，内置 `push / pull / pan / tilt / dolly / handheld`（参数带默认值）；QA 校验未知运镜 / 未知参数键 / 运镜时长不得超过镜头；`BlenderJob` 携带合并后的运镜（缺省时长 = 镜头时长）。driver 的相机烘焙在下一片。

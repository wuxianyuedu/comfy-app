## Fixed

代码成片角色动作：`rig` 挂到 `root` 下，`sit` / `turn` / `jump` / `run` 的位移与转身不再落在没有子级的空物体上；`sit` 改为屈髋坐地（按下沉量转动双腿到脚仍落地的角度，不再整体沉进地板）。新增真机动作冒烟 `scripts/renderer/blender/smoke-motion.ts`：与无动作对照片同帧比像素 —— 负控（未修复引擎）三条全 FAIL、0 像素差异，正控 `turn` / `sit` / `jump` 分别 1621 / 2359 / 4934 像素 PASS。

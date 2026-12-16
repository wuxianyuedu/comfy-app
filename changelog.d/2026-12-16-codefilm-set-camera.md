## Added

- **代码成片 · 场景预设带推荐机位**：`setPresetSchema` 增可选 `camera`（position/target/lens）；`window_room` 给室内广角机位（24mm，后墙内），`cloud_floor` 给已验证机位。工作台「套用场景」按钮改为 `setWithCameraRef`：一次写进 `setPresetRefs` 与每条镜头的 `cameraSpec`（含焦距）；用例覆盖。修复「从室外拍 window_room 只见墙」的取景问题。

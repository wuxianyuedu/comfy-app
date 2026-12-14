## Added

- **代码成片 · Blender 载荷进安装包 + 工作台 e2e（P4-C 收尾）**：`scripts/renderer/blender/**`（`driver.py` + `engine/*.py`）逐文件登记进 `RUNTIME_SCRIPTS` / `ALLOWED_SCRIPTS`，`build-desktop` 的启动脚本同步面扩到 `.py`，组装后逐件断言 `driver.py` 与 `engine/__init__.py` 在 `static/` 里；`REQUIRED_PAYLOAD_FILES` 同批加这两条代表性路径。新增 `e2e/codefilm-workbench.spec.ts`：建片 → 两镜可见 → 服务端校验通过 → 资产目录插入配色 → 渲染触发（有 Blender 进队列 / 无 Blender 给可读出口）。

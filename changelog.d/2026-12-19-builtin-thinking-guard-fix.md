## Fixed

- **无 caption 扩写节点的固件被 thinking 校验误拦**：`validateBuiltinWorkflow` 的判据 `thinking.length === 0 || thinking.some(为真)` 把「工作流根本没有 TextGenerateV2 节点」（`captionThinkingValues` 返回空数组）也判成「thinking 未关闭」，导致所有不含 caption 节点的固件（如 I2I 编辑类 `image_moss_image_edit`）转官方版一律被拒——而用户在编辑界面里压根找不到 thinking 开关。现在判据只在「存在 caption 扩写节点、且 thinking 开着」时才拦；顺带把用户可见提示里的 `ISSUE #5148` 去掉、改成自解释的性能后果（开着 thinking 单条出图 5~11 分钟、极易超时），并清掉 `registry.ts` 里剩余的 `#5148/#5377/#5378` 注释号（规则原因写进注释本身，仓库直接可查）。加防回归测试钉住「无 caption 节点不误拦」。

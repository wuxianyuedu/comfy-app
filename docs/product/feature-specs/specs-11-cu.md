# 11. ComfyUI 后端管理（FR-CU）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.11 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

---

#### FR-CU-01 后端控制视图

- 状态：已上线
- 需求：ComfyUI 有**自己的屏**：运行状态、启动 / 关闭 / 打开查看、
  卸载模型 / 卸载模型和执行缓存、每次启动的日志。与「设置 → 创作后端」
  （改配置）分开。
- 行为与验收：归全局视图（与「当前是哪个画布项目」无关）；
  切走再切回保留滚动与全屏日志态；探不到时说出候选与原因。
  状态区与日志区上下排布（间距 24px），日志滚动区铺满下方可用高度、
  不浪费空白；状态圆点运行中带呼吸、文案加粗、地址等宽降亮；按钮层级为
  「打开查看 / 在浏览器打开」主题紫实心主按钮、「启动」幽灵档、
  「关闭」危险档（浅红底），避免误触；「卸载模型 / 卸载模型和执行缓存」
  走 outline 档，只在明确运行中可点，卸载进行中两颗互斥禁用，结果经提示条
  反馈（对应 ComfyUI `POST /free` 的 `unload_models` / `free_memory` 两档）。
  **关闭与卸载都先二次确认（#5818）**：关闭说明会中断当前生成、已生成文件不受
  影响；卸载说明后续任务需重新加载 / 重新编译；动作进行中确认按钮保持 pending，
  不重复发请求。运行 / 排队中有任务时在「关闭」旁显示「当前有 N 条在跑 · M 条
  排队」，确认文案同步带上数量。
  **强制关闭（#6228）**：关闭旁另有独立「强制关闭 ComfyUI」，仍要显式二次
  确认。普通关闭定位不到 PID、或实例不是本应用 / 配置路径启动时，用户可显式
  请求 `force`；服务端仍要求 `probeComfyUi` 已确认 ComfyUI 正在响应，常规
  PID 定位失败后按实际监听端口反查 PID，再经 `killProcessTree` 终止整棵进程树
  （POSIX 用 `SIGKILL`，Windows 用 `taskkill /T /F`）。**不把“任意占端口
  进程”当作 ComfyUI**；目标未确认、PID 仍未定位、进程表查询失败、权限不足、
  反向代理或启动器拦截等情况如实返回原因。已生成文件不受影响；队列中的任务
  会被中断。
  启动日志逐行的 `[out]` / `[err]` 是标准输出 / 标准错误**流标记**、不代表是否
  出错（INFO 级日志也可能走 stderr），界面常驻一行释义；每行写入时间戳可
  一键隐藏 / 显示，隐藏只改展示、不改落盘原文与滚动跟随。
  运行中状态区另起一行显示当前实例的**启动命令行原文**（解释器 + main.py +
  参数），用于判断实例归属与排查端口占用；端口-only 且进程表定位不到时如实
  显示「未知」，不编造（#5647）。
  **ComfyUI 视图内的日志界面 ↔ 网页界面切换（#6294）**：在顶栏「ComfyUI」标题
  右侧放一枚切换按钮，在「ComfyUI 日志界面」（本页）与「ComfyUI 网页界面」（内嵌
  iframe 页签）之间一键来回，不必为看网页另外占一个临时页签。这一枚只在侧栏选中
  ComfyUI 这一视图时出现（不是所有界面都显示），ComfyUI 网页页签也不再进侧栏
  「临时页签」组。按钮文案说的是**按下去会去哪**（停在日志页上是「打开 ComfyUI
  网页」，停在网页上是「返回 ComfyUI 界面」）；页还没开过时这一按会当场把页签开
  出来（与「打开查看」同一份页签参数、同 id 不叠重复页签），后端未运行则该按钮
  禁用并说明「先启动 ComfyUI」。浏览器 / dev 形态没有内嵌页签可切，按钮不渲染。
- 落点：`src/components/studio/comfyui/ComfyuiControl.tsx`、
  `src/components/studio/panels/ComfyuiViewSwitch.tsx`（切换按钮，挂在 `TopBar` 标题右侧）、
  `src/lib/shell/comfyui-view-switch.ts`（去处 / 文案 / 动作三档判据）、
  `src/components/studio/logs/RuntimeLogBox.tsx`、
  `src/lib/comfyui/client.ts`（`freeComfyMemory`）

#### FR-CU-02 就绪探测与 ensure

- 状态：已上线
- 需求：用前确保后端就绪：探测 / 确保 / 停止 / 打开 / 状态查询。
- 行为与验收：`probeComfyUi()` / `ensureComfyUiReady()` 等是唯一入口；
  启动中不重复拉起（globalThis 单飞锁）；失败有退出报告
  （`lifecycle-exit.ts`），不静默。
- 落点：`src/lib/comfyui/lifecycle.ts`、`lifecycle-derive.ts`、
  `lifecycle-launch.ts`、`lifecycle-exit.ts`

#### FR-CU-03 队列与统计面

- 状态：已上线
- 需求：后端队列与统计可查（在跑 / 排队 / 系统状态），队列变化可订阅。
- 行为与验收：REST 面在 `/api/comfy/*`（ensure / liveness / queue /
  stats / state / queue events）；消费方不各自拼 ComfyUI 地址
  （端点收口见规范 12 §12.14）。
- 落点：`src/app/api/comfy/*/route.ts`

#### FR-CU-04 创作后端配置

- 状态：已上线
- 需求：设置里可配：安装路径 / 端口 / 启动参数 / comfy-cli Python 解释器 /
  CPU 档位 / 是否自动启动。
- 行为与验收：配置落设置分区「创作后端」；改端口不与 dev 端口族相撞
  （端口契约见规范 §1.1）；改路径后下次启动生效并有权威提示。
  安装路径填了无效内容（目录不存在 / 不是 ComfyUI 安装）时行上有红色提示，
  按目录是否存在分两种说法，且状态文案不再念「已配置」（#4138）。
- 落点：`src/server/api/routers/setting.ts`（`comfy*` procedures）、
  `src/app/(main)/settings/`

#### FR-CU-05 真出图前提（comfy-cli 解释器）

- 状态：已上线（带边界）
- 需求：桌包里要真出图，还需一个装好 comfy-cli 的 Python 解释器
  （百 MB 级环境，不随包）。
- 行为与验收：解释器路径填在「设置 → 创作后端」；留空时行上的错误
  与建议可读（指向指南第 4 点），不静默失败。
- 落点：`docs/guide-executor-host.md`、设置「创作后端」分区

#### FR-CU-06 ComfyUI 视图内日志界面 ↔ 网页界面切换

- 状态：已上线（落点修正：从窗口标题行移到顶栏标题右侧、收窄到只在 ComfyUI 视图）
- 需求（#6294）：在侧栏选中 ComfyUI 后，于顶栏「ComfyUI」标题右侧放一枚切换按钮，
  在「ComfyUI 日志界面」（主应用里的 FR-CU-01 那一屏）与「ComfyUI 网页界面」（内嵌
  iframe 页签）之间一键来回，不必为看网页另外占一个临时页签。
- 行为与验收：这一枚只在侧栏选中 ComfyUI 这一视图时出现（不是所有界面都显示），
  ComfyUI 网页页签也不再进侧栏「临时页签」组 —— 日志界面与网页界面都收在 ComfyUI
  视图内部来回切。按钮文案说的是**按下去会去哪** —— 停在日志页上是「打开 ComfyUI
  网页」，停在网页上是「返回 ComfyUI 界面」；按钮永远指向另一个去处，不存在按了
  原地不动的档。页签已开着时按下去只切页签、不重探内嵌策略、不重载 iframe；页还没
  开过时当场开页签（与「打开查看」同一份页签参数，同 id 只刷新、不叠重复页签）。
  后端未运行且页也没开过 ⇒ 按钮禁用并说明「先启动 ComfyUI」，不是按下去才报错；
  后端在不在跑不影响「返回 ComfyUI 界面」这一档。浏览器 / dev 形态没有内嵌页签可切，
  按钮不渲染。
- 落点：`src/components/studio/panels/ComfyuiViewSwitch.tsx`（按钮，由 `TopBar` 按
  `active === "comfyui"` 条件挂载）、
  `src/components/studio/hooks/use-comfyui-view-switch.ts`（取数与动作）、
  `src/lib/shell/comfyui-view-switch.ts`（去处 / 文案 / 动作三档判据）

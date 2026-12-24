## Fixed

- **双击启动引导的 comfy-cli 环境安装不再全程静默（ISSUE 7357）**：`run-local.ps1` 第 6 步「set-up comfy cli」此前把每个子进程的输出全部捕获进 `log/tools/comfy-cli-setup.log`，窗口里从「首次较慢，请勿关闭窗口」之后零输出——pip 步骤的超时预算本来是 600s/1800s，慢与挂死在用户眼里长得一模一样，只能盲等或强杀（强杀还会留下半成品 venv）。现在（逻辑仍只在跨平台唯一实现 `setup-comfy-cli-venv.mjs` 里，`.ps1` 薄壳不动）：
  - 每一步打印「开始（含超时预算）→ 完成（用时）/ 失败（exit + 用时）」；超时单独念「多为网络问题 + 换源出口（PIP_INDEX_URL / .env，官方源回退写法）」；
  - 建 venv、升 pip、装/升 comfy-cli、装 comfy-mcp 五个网络长步把子进程 stdio 直通窗口，pip 自己的下载进度实时可见；要解析 stdout 的本地步（`pip show` / `pip index versions` / import 探测）维持捕获档不受影响；
  - 开头把本轮 PyPI 源与出处念到窗口（慢/失败时最先该被看见的读数）；
  - `prepare-local-run.ps1` 第 6 步提示补「进度打在本窗口 + 明细日志路径」。
    自测钉形态：`stream:true` 覆盖数、`stdio:"inherit"` 在场、超时话术带换源出口、ps1 提示行（沿用该测试文件的源码扫描风格）。

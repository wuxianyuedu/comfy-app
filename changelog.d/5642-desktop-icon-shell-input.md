## Changed

- **换应用图标后，桌面壳会被算成「该重编了」**（#5642）：应用图标由 tauri-build 嵌进
  exe 的资源段（托盘图标取的是同一个 `default_window_icon()`），**只换图片不重编 =
  跑旧二进制**（还是旧图标）。此前「改了壳必须重编」这条判据（硬规则 5）盯的是
  `tauri.conf.json` / `build.rs` / `src-tauri/src/**` / `splash-assets/` 四类输入，
  `src-tauri/icons/` 不在其中 —— 换图标能一路合进主干而不触发任何重编提醒。
  现在 `src-tauri/icons/` 进判据集合，且与 launcher 侧「壳二进制时效」
  （`shellStaleWarning` 的 targets）**同集合**：提交门禁按暂存改动判「这次改了壳 →
  阻断未重编的提交」，启动前的旧壳提醒按同一份清单比时间戳。两份清单不许各数一半
  （`tests/shell-gate.test.ts` 逐字钉住）。
- **按项目规范重编桌面壳，并验证产物确实用新图标**（#5642）：本机
  `cd src-tauri && cargo build --release --features custom-protocol`（6m20s，产物
  `src-tauri/target/release/app.exe`，不入库）重编成功；从**产物 exe 的资源段里抽出**
  那枚 32×32 图标，与 `src-tauri/icons/32x32.png` **逐像素一致**（平均绝对差 0.00），
  与换图标之前的旧图标差异 90.31 ⇒ 产物确实带的是新图标（托盘图标同源，一并生效）。

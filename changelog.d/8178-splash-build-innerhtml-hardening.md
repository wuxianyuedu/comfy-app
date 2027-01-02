## Fixed

- `src-tauri/build.rs` 的启动页同步不再静默降级：`public/splash.html` 缺失、目录/读写/rename 失败全部硬失败让构建终止；始终声明 `cargo:rerun-if-changed`；先写同目录临时文件再原子 rename，只更新内容变化的副本。
- 启动页 `updateUI` 渲染阶段文案（含来自状态文件的 `phase` 字段）改用 `replaceChildren` + `createTextNode` 与独立 spinner 节点，不再对状态字段使用 `innerHTML`，含 HTML 字符的 phase 按纯文本显示；三份启动页副本同步更新。
- 新增启动页构建链路与文本渲染用例：副本与源逐字一致、build.rs 无 `cargo:warning` 且含硬失败/原子 rename、恶意 phase 不生成标签。

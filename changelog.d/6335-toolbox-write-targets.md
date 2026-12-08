## Changed

- 工具台把「会改文件 / 库」写清楚（#6335）：每个 danger 工具在目录里登记具体的写入 / 影响目标（目录 / 文件 / 数据库 / 注册表），详情页「来源」下方展示，运行确认框逐条列出。样例：`agent:index` → `.codegraph/` + `.zvec-grep/`；`db:migrate` / `db:push` → `db.sqlite`；`clean-target` → `src-tauri/target/`；`register-comfyapp-protocol` → `HKCU\Software\Classes\comfyapp`。新增用例守住「每个 danger 工具至少有一条目标」。

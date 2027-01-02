use std::path::PathBuf;

/// 编译期把 public/splash.html 同步进 src-tauri/splash-assets/，确保它一定被嵌入 exe。
///
/// 背景（两个坑）：
/// 1. Tauri 在 cargo build 时把 frontendDist 的**当时内容**编译进二进制。若编译时
///    该目录里还没有 splash.html，窗口加载 tauri://localhost/splash.html 就 404：
///    画面只剩窗口底色 #0A0A0F（纯黑），且页面 JS 不执行、永远不会自动跳转到
///    dev server —— 表现为「窗口黑屏」。
/// 2. 过去 frontendDist 指向 src-tauri/static，而 Next standalone 的 file tracing
///    会把整个项目（node_modules / python-venv / 各构建产物）塞进去（实测 8GB+），
///    再被 cargo build 一并嵌进 app.exe。现在 frontendDist 改为只放启动页的
///    splash-assets，独立运行所需资源改由 build-desktop.mjs 直接落到资源目录。
fn sync_splash_html() {
    // 无论源文件是否存在、目标是否已是最新，都声明依赖，避免删源后不重新触发本脚本。
    println!("cargo:rerun-if-changed=../public/splash.html");
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let src = manifest_dir.join("..").join("public").join("splash.html");
    let assets_dir = manifest_dir.join("splash-assets");

    // 缺源必须硬失败：静默 return 会把空/旧启动页嵌进 exe，冷启动直接黑屏。
    if !src.is_file() {
        panic!(
            "启动页源文件不存在：{}（public/splash.html 是启动页唯一源）",
            src.display()
        );
    }
    std::fs::create_dir_all(&assets_dir)
        .unwrap_or_else(|e| panic!("无法创建启动页资源目录 {}：{}", assets_dir.display(), e));

    let content = std::fs::read(&src)
        .unwrap_or_else(|e| panic!("无法读取启动页源文件 {}：{}", src.display(), e));

    // 两个目标（splash.html 与兜底 index.html）内容都与源文件一致时直接跳过，
    // 避免每次都改动 mtime 触发无谓的重新编译。
    let targets = [
        assets_dir.join("splash.html"),
        assets_dir.join("index.html"),
    ];
    let mut pending = Vec::new();
    for target in targets {
        let up_to_date = std::fs::read(&target)
            .map(|current| current == content)
            .unwrap_or(false);
        if !up_to_date {
            pending.push(target);
        }
    }
    if pending.is_empty() {
        return;
    }

    // 先把所有待更新副本写成同目录临时文件，再逐个原子 rename；任何一步失败都
    // 清理临时文件并 panic，不让构建带着半新半旧的启动页继续。
    let mut temps: Vec<(PathBuf, PathBuf)> = Vec::new();
    for target in &pending {
        let file_name = target
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("splash.html");
        let tmp = target.with_file_name(format!(".{}.tmp-{}", file_name, std::process::id()));
        if let Err(e) = std::fs::write(&tmp, &content) {
            for (written, _) in &temps {
                let _ = std::fs::remove_file(written);
            }
            let _ = std::fs::remove_file(&tmp);
            panic!("无法写入启动页临时文件 {}：{}", tmp.display(), e);
        }
        temps.push((tmp, target.clone()));
    }
    for (tmp, target) in &temps {
        if let Err(e) = std::fs::rename(tmp, target) {
            for (leftover, _) in &temps {
                let _ = std::fs::remove_file(leftover);
            }
            panic!("无法原子替换启动页 {}：{}", target.display(), e);
        }
    }
}

fn main() {
    sync_splash_html();

    // 自 Tauri 2.11 起，远程源（web server 承载的 main 窗加载 http://127.0.0.1:*）
    // 调用应用自建命令一律走 ACL，即使未配置 AppManifest 也会被强制解析并默认拒绝
    // （tauri 变更 fix#15266，见 launch-and-build.md §5 症状表）。
    // 这里声明全部应用命令，让 tauri-build 按 allow-<snake_case> 自动生成权限条目，
    // 供 capabilities 按窗口/来源授权（splash 本地命令 + main 远程 open_comfyui_window）。
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            // 用户界面（ComfyUI 页签）与壳**不同源**，属远程内容：本命令必须在
            // AppManifest 里声明，远程源才可能拿到 allow-webview-frame 权限。
            // 跨源 iframe 能否渲染由应用页自己的 CSP frame-src 决定
            // （next.config.js，须放行 ComfyUI 的本地源），与本清单无关。
            "allow_webview_frame",
            "get_launch_status",
            "get_app_url",
            "get_launch_log",
            // 面板按份切换后只读其中一份（ISSUE #6084）：每份单独一屏时，常驻轮询
            // 不必把五份日志尾全读一遍。
            "get_launch_log_section",
            // 启动页「服务端动态」：等待就绪窗口期里服务进程自己正在做什么
            // （ISSUE #4431）。只读一份 Next 日志尾，启动页可常驻轮询而不必展开面板。
            "get_server_activity",
            // 断开那一刻读回「应用服务为什么结束」的那条记录（ISSUE #1915）。
            // 消费方是**主窗口**的消息中心（远程源），因此必须在这里声明 ——
            // 自 Tauri 2.11 起远程源调用应用自建命令一律走 ACL，未声明即被默认拒绝。
            "get_app_service_exit",
            "set_splash_compact",
            // 启动页右上角的最小化 / 关闭（decorations: false 后唯一的窗口出口）：
            // 按钮走自己的两个命令，不把 core:window 的整面命令授权给启动页。
            "win_close",
            "win_minimize",
            // 更新回滚：安装前记录回滚点、启动健康确认、状态读取。
            "prepare_app_update",
            "mark_app_update_healthy",
            "get_app_update_rollback_state",
            "navigate_to_app",
            "open_comfyui_window",
            "activate_main_window",
            "should_activate_on_launch",
            // 退出前二次确认（ISSUE #7172）：有在跑任务时壳拦下退出、主窗弹确认框，
            // 前端回报在跑任务数 / 回声 / 确认 / 取消。主窗是远程源，必须在这里
            // 声明并在 capabilities/{remote,default}.json 授权。
            "report_active_tasks",
            "ack_exit_confirm",
            "confirm_exit",
            "cancel_exit",
        ]),
    ))
    .expect("tauri build failed");
}

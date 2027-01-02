#[cfg(not(debug_assertions))]
use std::net::TcpListener;
use std::net::TcpStream;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::{Emitter, Manager, Wry};

// ── 官方 first-party 插件 ──
use tauri_plugin_window_state::StateFlags as WindowStateFlags;

// 保活服务的「脱离 job 拉起」中介：同一个 exe 的 CLI 形态（见模块头）。
mod detached_spawn;
// 统一的「轮询等待」工具（audit §C.4 L5 / ISSUE #2192）：六处手写 sleep 轮询
// 循环的收敛点 —— 每拍先 tick 再探测，`continue` 不可能再跳过 sleep。
mod poll_clock;
// 按检出隔离的单实例保护与端口推导（launch-and-build.md §1.4 多检出并行）。
// 该模块自带平台实现（Windows 具名内核对象 / POSIX flock 锁文件 + Unix socket），
// 因此**不需要**在模块声明上做 cfg —— 调用点因此不用按平台分叉。
mod single_instance;
// 壳自编排（「只启动一个 exe」，ISSUE #784）：双击 app.exe 时由壳自己起
// dev-launcher.mjs —— **这是唯一的启动入口形态**（Python 启动器已随本 ISSUE
// 整体移除）。模块自带平台实现（Job Object / 环境块认亲只在 Windows 有），
// 调用点因此不用分叉。
mod shell_error;
mod shell_launch;
mod updater_rollback;
use shell_error::ShellCommandError;

/// 生产模式 sidecar（Next standalone server）句柄，应用退出时回收。
///
/// 用 **tauri-plugin-shell 的 CommandChild** 而不是 `std::process::Command`：
/// 官方的 shell 插件按平台选择解释器（Windows `cmd /C`、POSIX `sh -c`），
/// 这正是「跨平台启动链路」里最不能自己手写的一段（AGENTS 硬规则 3）。
/// 注意插件的 `kill()` **并非**无条件回收整棵树：树级回收（POSIX 进程组 /
/// Windows Job）只在 spawn 时启用了 `.set_process_group(true)` 才有，而本侧
/// 刻意没启用——那会再叠一层不带 `BREAKAWAY_OK` 的 job，保活服务的逃逸
/// （`CREATE_BREAKAWAY_FROM_JOB`）会被它拦下。树级回收由两道专职机制承担：
/// 正常关窗走 `kill_sidecar`（插件单杀 + `reap-process.mjs` 补刀）；壳被硬杀走
/// `attach_sidecar_kill_on_close_job` 挂上的 `KILL_ON_JOB_CLOSE` job（ISSUE #4165，
/// 句柄由壳持有）。自持 `Command::new` + `taskkill` 的写法在 POSIX 上只剩单杀
/// leader —— node 之下的 next-server 会残留成孤儿，继续占端口锁日志。
#[cfg(not(debug_assertions))]
static SIDECAR: Mutex<Option<tauri_plugin_shell::process::CommandChild>> = Mutex::new(None);

/// 壳是否亲眼看到 sidecar 的 `Terminated` 事件（ISSUE #4151）。一经置位不复位：
/// 句柄在壳的整个生命周期里都指向同一个 PID，看到它退出之后 PID 探测就既不必
/// 再做、也不可信（PID 理论上会被系统复用）——死亡本身已经是进程外事实。
/// 句柄本身仍留在槽位里不摘：退出时 `kill_sidecar` 还要靠它回收作业里可能残留
/// 的孙辈进程（AGENTS 硬规则 3：必须杀整棵树），清槽位等于放弃那道回收。
#[cfg(not(debug_assertions))]
static SIDECAR_TERMINATED: AtomicBool = AtomicBool::new(false);

/// 运行期重拉的通知通道（唯一接收方是 `supervise_sidecar` 监督线程）。每次
/// `CommandEvent::Terminated` 把退出码送到这里；启动期尚未挂监督线程时通道为空，
/// 那时由 `spawn_sidecar` 自己的启动重试循环消费 `SIDECAR_TERMINATED`。
/// 退出通知的形态：`(代次, 退出码)`。别名收住签名，免得 clippy 判类型过繁。
#[cfg(not(debug_assertions))]
type SidecarExitSignal = (u32, Option<i32>);
#[cfg(not(debug_assertions))]
type SidecarExitSender = std::sync::mpsc::Sender<SidecarExitSignal>;
#[cfg(not(debug_assertions))]
type SidecarExitReceiver = std::sync::mpsc::Receiver<SidecarExitSignal>;

#[cfg(not(debug_assertions))]
static SIDECAR_EXIT_TX: Mutex<Option<SidecarExitSender>> = Mutex::new(None);

/// 每次 `spawn_sidecar_attempt` 递增一代：退出通知带着所属代次，监督线程只认
/// 当前那一代 —— 上一次失败重试迟到的 `Terminated` 通知不会把刚起来的新实例
/// 误判成崩溃（误判会白白重启一个健康服务）。
#[cfg(not(debug_assertions))]
static SIDECAR_GENERATION: AtomicU32 = AtomicU32::new(0);

/// 壳正在退出：`kill_sidecar` 先置位再杀进程，监督线程看到它就不再重拉
/// （否则关窗时的正常 `Terminated` 会被误当成崩溃、把服务重新拉起来）。
#[cfg(not(debug_assertions))]
static SIDECAR_SHUTTING_DOWN: AtomicBool = AtomicBool::new(false);

/// 自动重启耗尽后推给主窗的事件名；与 `src/lib/shell/app-service-exit.ts` 的
/// `SIDECAR_RESTART_EXHAUSTED_EVENT` 同一字面量（跨语言只能各写一次，靠契约用例钉住）。
#[cfg_attr(debug_assertions, allow(dead_code))]
const SIDECAR_RESTART_EXHAUSTED_EVENT: &str = "shell:sidecar-restart-exhausted";

/// 远程源 capability 的权限模板（`src-tauri/capabilities/remote.json`）。
///
/// 模板本身是惰性的（`local: false`、`remote.urls: []`）；app 自己的端口要等
/// dev 端口解析 / standalone `pick_free_port()` 之后才知道，所以由导航前的
/// [`register_remote_capability`] 按实际应用 URL 填入精确 origin 后再动态注册。
const REMOTE_CAPABILITY_TEMPLATE: &str = include_str!("../capabilities/remote.json");

/// 应用级状态：由 launcher 通过环境变量传入项目根目录，
/// 启动页调用 get_launch_status / navigate_to_app 时使用。
struct AppState {
    project_root: Mutex<String>,
    app_url: Mutex<String>,
    /// 应用窗口是否已显示过。启动期 main 一直隐藏待命，只有首次显示才需要
    /// 「不抢前台」处理（见 show_main_window_without_focus）。
    shown: Mutex<bool>,
    /// 是否允许把应用窗口顶到前台。默认 false：启动耗时期间用户可能已切到
    /// 别的窗口，加载完成后突然抢焦点会把正在看的内容打断。由启动器按
    /// COMFYAPP_FOREGROUND 控制；应用已在前台 / 用户主动唤起时不改配置直接放行。
    foreground: Mutex<bool>,
    /// 「窗口只显示到任务栏、用户还没看过」——**只用于退出时的一条诊断日志**。
    /// ISSUE #3562 起不再驱动任何窗口动作：此前它对应一次任务栏闪烁请求，而闪烁
    /// 被重复触发又从没有停止动作，用户看到的是后台莫名的红色高亮。
    attention: Mutex<bool>,
    /// 本次启动的「前端自动唤起前台」是否已被消费。
    /// `COMFYAPP_FOREGROUND` 是进程级持久值，而 `useStartupForeground` 会在组件
    /// 每次挂载时重问一次；不消费掉就是「页面一重挂就抢一次前台」（ISSUE #3562）。
    startup_activation_consumed: Mutex<bool>,
    /// 用户在启动期关闭了启动页（放弃本次启动）。壳进程随即整体退出；置位是
    /// 为了在退出生效前的瞬间，拦住所有「把隐藏主窗显示出来」的后续路径
    /// （页面加载完成的窗口交接、150s 安全网、就绪兜底导航），避免用户已经
    /// 放弃的启动又把窗口弹出来。
    abandoned: Mutex<bool>,
    /// 窗口显示链路的运行期读数（ISSUE #3569）：**只做诊断，不参与前台判决**。
    /// Win32 前台 / Z 序在 CI 里取不到，源码形态判据也看不出「交接完成后又被
    /// 重放了几次」；这三个计数与对应日志把重放变成可机器读的信号，供壳冒烟
    /// 脚本与人工排查取用（只读出口见 `window_show_diagnostics`）。
    show_attempts: AtomicU32,
    auto_show_skipped: AtomicU32,
    focus_granted: AtomicU32,
    /// 本次启动是不是 standalone 形态（壳自己拉起内嵌 server）。
    ///
    /// 值来自 `run()` 里那次 `ensure_launch_mode`（判据只在那一处），在建状态时
    /// 就记下。存在的理由：standalone 的安装目录里「项目根为空」是常态，而
    /// `get_launch_status` 原先把空根一律当成「环境问题」来报（要用户回检出启动 /
    /// 去跑构建脚本），一次健康启动的启动页上因此满是指出错方向的段落。
    standalone: Mutex<bool>,
    /// 「应用窗口已经导航到应用页面」的一次性标记（ISSUE #3857）：启动页的
    /// 探测 tick 在失败 3 秒后重试，`navigate_to_app` 可能被反复 invoke；每次
    /// 都重新导航 + 新起两个看护线程。防重入口在壳侧，前端节流只是第二道。
    navigated: AtomicBool,
    /// 交换窗口失败后的「重导航循环」是否在跑（ISSUE #4328）：启动页 250ms
    /// 轮询 `get_launch_status`，借此把「服务已就绪，正在加载应用…」翻成可见的
    /// 失败/重试态，而不是无声地永远等下去。置位与清除都在 `spawn_renavigate`。
    renavigating: AtomicBool,
    /// 退出前确认（ISSUE #7172）：前端上报的在跑任务数与挂起中的确认提示。
    /// 判据钉在主窗 `CloseRequested`（未开 closeKeepTray 那支）与托盘「退出」，
    /// 口径见 `ExitGuardState` 的注释与 launch-and-build.md §1.9。
    exit_guard: Mutex<ExitGuardState>,
}

impl AppState {
    fn new(project_root: String, app_url: String, foreground: bool, standalone: bool) -> Self {
        Self {
            project_root: Mutex::new(project_root),
            app_url: Mutex::new(app_url),
            shown: Mutex::new(false),
            foreground: Mutex::new(foreground),
            attention: Mutex::new(false),
            startup_activation_consumed: Mutex::new(false),
            show_attempts: AtomicU32::new(0),
            auto_show_skipped: AtomicU32::new(0),
            focus_granted: AtomicU32::new(0),
            abandoned: Mutex::new(false),
            standalone: Mutex::new(standalone),
            navigated: AtomicBool::new(false),
            renavigating: AtomicBool::new(false),
            exit_guard: Mutex::new(ExitGuardState::default()),
        }
    }

    /// 标记「用户已放弃本次启动」并返回标记前的值（幂等：重复关闭启动页只记一次）。
    fn mark_abandoned(&self) -> bool {
        let mut abandoned = self
            .abandoned
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let was = *abandoned;
        *abandoned = true;
        was
    }

    fn is_abandoned(&self) -> bool {
        *self
            .abandoned
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn foreground(&self) -> bool {
        *self
            .foreground
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// 前端「本次启动要不要自动给前台」的**一次性**答复。
    ///
    /// 判据仍是 `foreground`，但只放行第一次：应用内页签切换 / 路由重挂 /
    /// WebView 重载都会重新跑 `useStartupForeground`，若每次都返回 true，
    /// 用户切到别的应用后会被一次次拉回来（ISSUE #3562）。壳在窗口交接那一刻
    /// 已经按 `configured` 给过前台，前端这一跳只是补唤，消费掉不影响启动体验。
    fn take_startup_activation(&self) -> bool {
        if !self.foreground() {
            return false;
        }
        let mut consumed = self
            .startup_activation_consumed
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if *consumed {
            return false;
        }
        *consumed = true;
        true
    }

    /// 标记应用窗口已显示过并返回「本次是否为首次显示」。
    fn mark_shown(&self) -> bool {
        let mut shown = self
            .shown
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let first = !*shown;
        *shown = true;
        first
    }

    /// 应用窗口是否已经显示过（交接完成 / 安全网强制显示）。
    ///
    /// 用于给「主窗首帧看护」一个确定的退出界标（见 watch_main_first_paint）：
    /// 窗口一旦显示出来，就不再往页面里注入加载占位——顺手注入的 `eval` 会在
    /// 页面**就位之后**才执行，那一刻用户可能已经在用真界面了。
    fn is_main_shown(&self) -> bool {
        *self
            .shown
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn set_attention(&self, value: bool) {
        *self
            .attention
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = value;
    }

    fn take_attention(&self) -> bool {
        let mut a = self
            .attention
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let had = *a;
        *a = false;
        had
    }

    fn project_root(&self) -> String {
        self.project_root
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    fn app_url(&self) -> String {
        self.app_url
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    /* release-only 使用者（`navigate_to_app` / `fallback_without_splash` 都在
     * `#[cfg(not(debug_assertions))]` 里）：debug 档 clippy 看不见它们。 */
    #[cfg_attr(debug_assertions, allow(dead_code))]
    fn set_app_url(&self, url: String) {
        *self
            .app_url
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = url;
    }

    /// 重导航循环的置位 / 清除与读取（唯一写点是 `spawn_renavigate`）。
    fn set_renavigating(&self, value: bool) {
        self.renavigating.store(value, Ordering::SeqCst);
    }

    fn is_renavigating(&self) -> bool {
        self.renavigating.load(Ordering::SeqCst)
    }

    fn is_standalone(&self) -> bool {
        *self
            .standalone
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// 进入一次「显示主窗」请求（含随后被早退拦下的那一次）。
    fn note_show_attempt(&self) -> u32 {
        self.show_attempts.fetch_add(1, Ordering::Relaxed) + 1
    }

    /// 自动交接被幂等早退拦下 —— 「交接完成后又被重放」唯一的机器读信号。
    /// 壳冒烟脚本只要看交接完成后这个数还在不在涨即可，不必去猜 Win32 前台。
    fn note_auto_show_skipped(&self) -> u32 {
        let skipped = self.auto_show_skipped.fetch_add(1, Ordering::Relaxed) + 1;
        log::info!(
            "[ComfyAPP] window-show diagnostics: reason=already_shown skipped={} attempts={}",
            skipped,
            self.show_attempts.load(Ordering::Relaxed)
        );
        skipped
    }

    fn note_focus_granted(&self) -> u32 {
        self.focus_granted.fetch_add(1, Ordering::Relaxed) + 1
    }

    fn window_show_snapshot(&self) -> WindowShowSnapshot {
        WindowShowSnapshot {
            attempts: self.show_attempts.load(Ordering::Relaxed),
            auto_show_skipped: self.auto_show_skipped.load(Ordering::Relaxed),
            focus_granted: self.focus_granted.load(Ordering::Relaxed),
        }
    }
}

/// 默认开发 URL：端口经 `single_instance::resolve_app_port()` 解析
/// （环境变量 → 检出 `.env` → 路径推导，唯一出口，见 single_instance 模块注释
/// 与 launch-and-build.md §1.1）。
///
/// **不要再在这里自己读 `COMFYAPP_PORT`**：那会漏掉 `.env` —— 壳不经过 Node，
/// 只看环境变量就会按路径推导出另一个端口并导航过去，dev server 其实在 `.env`
/// 写的那个端口上（ISSUE #821 的现场：启动页卡在「等 dev server」）。
fn default_dev_url(host: &str) -> String {
    // 入口停在根路径（#4957，随 #4881）：/ 即创作台，不再把地址拼成 /workspace。
    format!("http://{}:{}/", host, single_instance::resolve_app_port())
}

/// 判断主机名是否为回环地址（本机来源）。允许 `localhost` / `127.0.0.1` / `::1`。
fn is_loopback_host(host: &str) -> bool {
    let normalized = host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_ascii_lowercase();
    matches!(normalized.as_str(), "localhost" | "127.0.0.1" | "::1")
}

/// 从实际要导航到的应用 URL 推导远程 capability 的精确来源模式。
///
/// 只取 URL 的 origin（scheme + host + port），并补一个 `/` 让 Tauri 的
/// `RemoteUrlPattern` 把 pathname 当作 `*`（同一 origin 下的任意路由都匹配），
/// 但端口与主机名必须逐字一致 —— 不生成 `127.0.0.1:*` / `localhost:*` 通配。
/// 同时强制回环主机：远程 capability 授予 updater/process/窗口控制等高权限，
/// 只允许本机应用来源持有；非回环地址必须被拒绝（如需远程源，另走显式白名单能力）。
fn remote_capability_url(app_url: &str) -> Result<String, String> {
    let parsed: tauri::Url = app_url
        .parse()
        .map_err(|e| format!("无法解析应用 URL {app_url}：{e}"))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(format!("应用 URL 仅支持 http/https：{app_url}"));
    }
    let host = parsed.host_str().unwrap_or_default();
    if host.is_empty() {
        return Err(format!("应用 URL 缺少主机名：{app_url}"));
    }
    if !is_loopback_host(host) {
        return Err(format!(
            "应用 URL 必须是回环地址（localhost/127.0.0.1/::1），拒绝非本机来源：{app_url}"
        ));
    }
    let origin = parsed.origin().ascii_serialization();
    if origin.contains('*') {
        return Err(format!("应用 URL 的 origin 不得含通配符：{origin}"));
    }
    Ok(format!("{origin}/"))
}

/// 把权限模板里的空 `remote.urls` 替换成实际应用 origin，返回可交给
/// `Manager::add_capability` 的 capability JSON。
fn remote_capability_json(template: &str, app_url: &str) -> Result<String, String> {
    let pattern = remote_capability_url(app_url)?;
    let mut capability: serde_json::Value = serde_json::from_str(template)
        .map_err(|e| format!("远程 capability 模板不是合法 JSON：{e}"))?;
    let object = capability
        .as_object_mut()
        .ok_or_else(|| "远程 capability 模板顶层必须是对象".to_string())?;
    object.insert(
        "remote".to_string(),
        serde_json::json!({ "urls": [pattern] }),
    );
    Ok(capability.to_string())
}

/// 在主导航到应用 URL 之前，把远程源 capability 绑定到该 URL 的精确 origin。
fn register_remote_capability(app: &tauri::AppHandle, app_url: &str) -> Result<(), String> {
    let json = remote_capability_json(REMOTE_CAPABILITY_TEMPLATE, app_url)?;
    app.add_capability(json)
        .map_err(|e| format!("注册远程 capability 失败：{e}"))?;
    log::info!("[ComfyAPP] remote capability bound to exact origin for {app_url}");
    Ok(())
}

/// 从项目根目录读取启动状态文件 run/launch-status.json。
///
/// **读不到时不再只是一句 Err**（ISSUE #784 手验反馈：「启动状态文件也没有」）：
/// 「编排器还没写」与「项目根推不出来 / 文件在另一个地方」这两件事实在太容易
/// 混为一谈，而它们的处理方式完全相反（前者等，后者修环境）。因此失败时返回
/// 一份**壳自持的兜底状态**：`phase: "no-status-file"`，`reason` 说明是哪一种，
/// 附上诊断出口（壳侧链路日志 / 壳日志 / 应然路径）。
///
/// 但判据仍然要能分辨**真故障**：读失败若是「权限 / IO 错误」而不是
/// `NotFound`，那是实打实的问题，照样回 Err —— 不能被兜底吞掉。
///
/// async 形态（ISSUE #4272）：启动页每 250ms 轮询一次，不占主线程。
/// 同步文件 IO 落在**阻塞线程池**而非 tokio worker（ISSUE #4335）：常驻轮询
/// 叠加阻塞 IO 会周期性占用 async worker，与输出泵的同步 IO 同类相长。
/// 把「交换窗口失败、正在重导航」注入启动状态 JSON（ISSUE #4328）。
///
/// 启动页 250ms 轮询的就是这一份状态：失败态借同一条通道透出，页面据此把
/// 「服务已就绪，正在加载应用…」翻成可见的错误/重试态。状态文件本身是
/// 编排器的权威产物，这里只加字段不改写它的任何值；解析失败（不应发生）
/// 时原样返回，不吞掉原始状态。
fn inject_navigate_stalled(status: &str, stalled: bool) -> String {
    if !stalled {
        return status.to_string();
    }
    match serde_json::from_str::<serde_json::Value>(status) {
        Ok(mut value) if value.is_object() => {
            value["navigateStalled"] = serde_json::Value::Bool(true);
            value.to_string()
        }
        _ => status.to_string(),
    }
}

#[tauri::command]
async fn get_launch_status(state: tauri::State<'_, AppState>) -> Result<String, ShellCommandError> {
    let root = state.project_root();
    if root.is_empty() {
        // standalone 形态：安装目录里本来就没有检出，「没有状态文件」是设计如此，
        // 不是环境问题。这一支必须走在 WARN 之前：启动页每 250ms 问一次，按「环境
        // 问题」报会让一次健康启动刷出上千行同样的 WARN（实测 33 分钟 2MB），
        // 而那段提示（回检出启动 / 去跑构建脚本）对装完双击的用户全是错的方向。
        if state.is_standalone() {
            return Ok(no_status_payload(
                "",
                "独立版由桌面壳直接拉起内嵌服务，没有编排器的状态文件；服务就绪后会自动进入应用。",
            ));
        }
        // 项目根为空 = 壳推不出来：这不是「还没写」，壳写不进去就是因为没根。
        // 返回结构化兜底（让启动页能说出原因）而不是 Err（Err 在页面上只是一句
        // 无信息量的「读不到」）。
        log::warn!(
            "[ComfyAPP] get_launch_status: COMFYAPP_PROJECT_ROOT 为空，无法定位启动状态文件"
        );
        let searched = project_root_search_hint();
        return Ok(no_status_payload(
            "",
            &format!(
                "项目根未推导出来：壳找不到 run/launch-status.json。\
         已按「环境变量 → exe 所在目录逐级上溯 → 当前目录逐级上溯」找过，没有一处像本检出\
         （认 package.json + scripts/dev-launcher.mjs）。{searched}\
         若是把 exe 复制到别处运行：检出不完整时请回到项目根的 src-tauri/target/release/ 启动；\
         独立模式（standalone）的产物请用 tools\\build\\build-standalone.ps1 构建。"
            ),
        ));
    }
    let path = shell_launch::status_file_path(&root);
    // 同步文件 IO 挪进**阻塞线程池**（ISSUE #4335）：本命令被启动页 250ms 常驻
    // 轮询，read_to_string 留在 async 命令体里就等于周期性占用 tokio worker 做
    // 阻塞 IO。spawn_blocking 对调用方仍是异步等待；磁盘慢时最多占住一条阻塞
    // 线程，worker 池不受影响。
    let renavigating = state.is_renavigating();
    tauri::async_runtime::spawn_blocking(move || match std::fs::read_to_string(&path) {
        Ok(text) => Ok(inject_navigate_stalled(&text, renavigating)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            // 编排器还没写（正常启动窗口期）或路径不对（环境问题）——两者都可能，
            // 因此把判断所需的事实（应然路径 + 壳侧日志位置）一起给出去。
            log::info!("[ComfyAPP] 启动状态文件尚未出现：{}", path.display());
            Ok(no_status_payload(
                &root,
                &format!(
          "启动状态文件尚未出现（{}）。若是刚双击启动，编排器写第一份状态前有 1~2 秒空档；\
           若持续为空，说明编排器没能起来 —— 先看壳侧编排链路日志。",
          path.display()
        ),
            ))
        }
        Err(e) => Err(ShellCommandError::launch_status_read_failed(format!(
            "无法读取启动状态文件：{} ({})",
            path.display(),
            e
        ))),
    })
    .await
    .map_err(|e| ShellCommandError::task_failed(format!("启动状态读取任务失败：{e}")))?
}

/// 构造「没有状态文件」时的兜底状态（形态与编排器写的那份同域 + 多两个字段）。
///
/// `progress` 保持 < 1 且 `error: false`（这是「还没到」不是「失败」）——
/// 启动页据此继续显示等待动画，而不是把一次正常启动画成错误。
fn no_status_payload(root: &str, reason: &str) -> String {
    let launch_log = if root.is_empty() {
        String::new()
    } else {
        shell_launch::launch_log_path(root).display().to_string()
    };
    let shell_log = if root.is_empty() {
        String::new()
    } else {
        shell_launch::shell_log_path(root).display().to_string()
    };
    serde_json::json!({
    "phase": "no-status-file",
    "progress": 0,
    "message": reason,
    "error": false,
    "noStatusFile": true,
    "diagnostics": {
      "projectRoot": root,
      "launchLog": launch_log,
      "shellLog": shell_log,
      "statusFile": if root.is_empty() { String::new() } else { shell_launch::status_file_path(root).display().to_string() },
    },
    "updatedAt": "shell",
  })
  .to_string()
}

/// 关闭启动页：失败记 WARN 并**就地重试一次**（ISSUE #4348）。
///
/// 交接路径上 `close()` 偶发失败（窗口正在销毁 / WebView 忙）原先被 `let _`
/// 吞掉：主窗已显示不至卡死，但启动页可能残留在屏幕上，splash 相关的看门狗
/// 与安全网还会继续空转。这里把「吞错」换成「读数 + 一次有界重试」——仍不因
/// 关页失败反过来中止交接；两次都失败时 ERROR 留痕，现场可查。
fn close_splash_window(handle: &tauri::AppHandle) {
    for attempt in 1..=2 {
        match handle.get_webview_window("splash") {
            Some(splash) => match splash.close() {
                Ok(()) => return,
                Err(e) => {
                    log::warn!("[ComfyAPP] 关闭启动页失败（第 {attempt} 次）：{e:?}");
                    std::thread::sleep(Duration::from_millis(100));
                }
            },
            // 已经不在了：目标达成。
            None => return,
        }
    }
    log::error!(
        "[ComfyAPP] 启动页关闭重试后仍失败：启动页可能残留（窗口可能正在销毁），现场见壳日志"
    );
}

/// 启动页检测到 ready 后，让 Rust 侧把「应用」窗口（main，隐藏）导航到真正的应用 URL。
/// 启动页（splash）保持可见，直到 main 的页面真正加载完成（on_page_load Finished）才交换窗口。
/// 这比前端直接 window.location 更可靠，可跨越 tauri:// 与 http:// 协议边界。
#[tauri::command]
fn navigate_to_app(
    state: tauri::State<'_, AppState>,
    app_handle: tauri::AppHandle,
) -> Result<(), ShellCommandError> {
    /* 一次性防重入（ISSUE #3857）：启动页的探测 tick 失败 3 秒后重试，本命令可能
     * 被反复 invoke；每次都重新导航（= 已加载页面整页重载）并新起两个看护线程。
     * 壳侧先抢标记：抢到才执行；导航失败把标记还回去，前端的重试闸照常生效。 */
    if state.navigated.swap(true, Ordering::SeqCst) {
        log::info!("[ComfyAPP] navigate_to_app: 已导航过，跳过重复 invoke");
        return Ok(());
    }
    let url = state.app_url();
    log::info!("[ComfyAPP] navigate_to_app called with url: {}", url);
    // 导航一发起，主窗画面就离开启动页；在应用画好首帧之前由探测持续注入加载占位，
    // 避免这段时间露出 WebView2 空白 / 内嵌错误页（见 watch_main_first_paint）。
    watch_main_first_paint(app_handle.clone(), true);
    let parsed: tauri::Url = match url.parse() {
        Ok(parsed) => parsed,
        Err(e) => {
            state.navigated.store(false, Ordering::SeqCst);
            return Err(ShellCommandError::invalid_url(format!(
                "非法 URL {}: {e}",
                url
            )));
        }
    };
    if let Err(e) = register_remote_capability(&app_handle, &url) {
        state.navigated.store(false, Ordering::SeqCst);
        return Err(ShellCommandError::navigate_failed(format!(
            "注册远程源访问权限失败：{e}"
        )));
    }
    if let Some(win) = app_handle.get_webview_window("main") {
        if let Err(e) = win.navigate(parsed) {
            state.navigated.store(false, Ordering::SeqCst);
            return Err(ShellCommandError::navigate_failed(format!(
                "导航失败: {e:?}"
            )));
        }
        log::info!("[ComfyAPP] navigate_to_app: navigation dispatched");
    } else {
        state.navigated.store(false, Ordering::SeqCst);
        return Err(ShellCommandError::window_not_found("main"));
    }

    // 安全网：若 150s 内「应用」窗口仍未就绪（on_page_load 未触发，极端情况下后端可响应
    // 但页面一直加载不出），强制显示主窗口并关闭启动页，避免用户永久卡在启动页。
    let monitor = app_handle.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(150));
        let abandoned = monitor
            .try_state::<AppState>()
            .map(|s| s.is_abandoned())
            .unwrap_or(false);
        if abandoned {
            // 用户已关闭启动页放弃本次启动，壳正在退出：不再把主窗显示出来。
            return;
        }
        let splash_open = monitor.get_webview_window("splash").is_some();
        let main_window = monitor.get_webview_window("main");
        let main_hidden = match &main_window {
            Some(m) => !m.is_visible().unwrap_or(false),
            None => false,
        };
        if splash_open && main_hidden {
            // 强制交接：主窗可能还停在空白 / 错误页，先注入占位再显示，别把空白顶给用户
            watch_main_first_paint(monitor.clone(), true);
            if let Some(m) = &main_window {
                // 此刻主窗页面要么没加载完、要么已是内嵌错误页：先恢复原生标题栏，
                // 保证错误页上也有可点的关闭按钮（ISSUE #4696）；应用页面真正加载
                // 成功后由 on_main_page_finished 交还给前端标题行。
                show_native_title_bar_while_offline(m, "安全网强制交换");
            }
            show_main_window_without_focus(&monitor, false);
            close_splash_window(&monitor);
        }
    });
    Ok(())
}

/// 让已显示的应用窗口回到前台并清掉任务栏提醒。
///
/// 用户显式唤起（托盘「打开主界面」、二次启动）时调用——这类场景不适用
/// 「不打断」策略：用户就是想看它。
#[tauri::command]
fn activate_main_window(app_handle: tauri::AppHandle) -> Result<(), ShellCommandError> {
    show_main_window_without_focus(&app_handle, true);
    Ok(())
}

/// 供前端在挂载时询问「应用窗口是否应自动给前台」。
///
/// 判据在壳进程里（`COMFYAPP_FOREGROUND`，由启动器按「前台本来就是本应用 /
/// 显式冷启动 / 唤起已有实例」注入，见 scripts/start_tauri_launcher.py 的
/// decide_foreground）。放在 Rust 侧而不是前端读 env，是因为只有服务端渲染
/// 阶段能拿到非 `NEXT_PUBLIC_` 前缀的变量，客户端读不到会一律降级成「不给前台」。
///
/// **一次性消费**（ISSUE #3562）：这个命令在组件每次挂载时都会被问到，而
/// `foreground` 是进程级持久值。不消费就会把「启动那一次该给前台」演成
/// 「页面每重挂一次就抢一次前台」。
#[tauri::command]
fn should_activate_on_launch(state: tauri::State<'_, AppState>) -> bool {
    state.take_startup_activation()
}

/// 窗口显示链路的运行期读数（ISSUE #3569）：给排查与壳冒烟的**只读**诊断出口。
///
/// 判据仍在 `show_main_window_without_focus()`；这里只把 `AppState` 的三个计数
/// 原样返回，不推断「这次重放合不合法」——那要由壳冒烟脚本结合 Win32 前台 /
/// Z 序读数去判。壳日志里另有一份退出汇总（见 `RunEvent::ExitRequested`）。
#[derive(serde::Serialize)]
struct WindowShowSnapshot {
    attempts: u32,
    auto_show_skipped: u32,
    focus_granted: u32,
}

#[tauri::command]
fn window_show_diagnostics(state: tauri::State<'_, AppState>) -> WindowShowSnapshot {
    state.window_show_snapshot()
}

/// 前端上报当前在跑任务数（ISSUE #7172，退出前确认的判据输入，口径见 [`ExitGuardState`]）。
///
/// 值由 `ExitConfirmGuard` 从 `/api/comfy/queue` 快照推出（与队列页 / 状态栏同源）；
/// 归零时壳会一并撤掉挂起中的确认提示。
#[tauri::command]
fn report_active_tasks(state: tauri::State<'_, AppState>, count: u32) {
    let mut guard = state
        .exit_guard
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    guard.set_running_tasks(count);
}

/// 前端回声「退出确认框已显示」（ISSUE #7172）：回声之后壳不再按超时自动放行，
/// 一直等 `confirm_exit` / `cancel_exit`。返回是否认这一声（序号过期 = false）。
#[tauri::command]
fn ack_exit_confirm(state: tauri::State<'_, AppState>, seq: u64) -> bool {
    let mut guard = state
        .exit_guard
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    guard.acknowledge(seq)
}

/// 用户在退出确认框点「仍然退出」（ISSUE #7172）：立即退出，`RunEvent::Exit` 的
/// 进程树回收照旧。
#[tauri::command]
fn confirm_exit(app: tauri::AppHandle, state: tauri::State<'_, AppState>) {
    {
        let mut guard = state
            .exit_guard
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.cancel();
    }
    log::info!("[ComfyAPP] exit confirmed by user with running tasks");
    app.exit(0);
}

/// 用户在退出确认框点「继续运行」/ 关掉弹框（ISSUE #7172）：撤掉挂起的提示，
/// 应用继续运行；下一次退出请求会重新问。
#[tauri::command]
fn cancel_exit(state: tauri::State<'_, AppState>) {
    let mut guard = state
        .exit_guard
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    guard.cancel();
}

/// 供启动页读取当前应用目标 URL，用于自主探测后端是否就绪。
#[tauri::command]
fn get_app_url(state: tauri::State<'_, AppState>) -> String {
    state.app_url()
}

/// 打开 webview 的开发者工具（DevTools）—— 排查渲染 / 脚本性能用。
///
/// **只在编译期带 `devtools` feature 的壳里有这个能力**
/// （`cargo build --release --features custom-protocol,devtools`）：tauri 的
/// `open_devtools()` 本身门在 `#[cfg(any(debug_assertions, feature = "devtools"))]`
/// 后面，而本仓库的壳一律是 release 构建（`debug_assertions` 恒为 false），
/// 所以「能不能开」完全由这个 feature 决定 —— 见 Cargo.toml 的同名条目。
///
/// 两个命令都要有：`generate_handler!` 是**编译期展开的静态清单**，少了任一份
/// 都会让另一种构建直接编译不过。
#[cfg(feature = "devtools")]
#[tauri::command]
fn open_devtools(app_handle: tauri::AppHandle) -> Result<(), ShellCommandError> {
    let Some(win) = app_handle.get_webview_window("main") else {
        return Err(ShellCommandError::window_not_found("main"));
    };
    win.open_devtools();
    log::info!("[ComfyAPP] devtools opened (feature devtools)");
    Ok(())
}

/// 未启用 `devtools` feature 时的存根：**始终存在、始终拒绝**。
///
/// 前端靠它区分「这个壳没有调试能力」与「调用失败」，据此隐藏入口而不是
/// 让用户点一个必然报错的按钮。
#[cfg(not(feature = "devtools"))]
#[tauri::command]
fn open_devtools(_app_handle: tauri::AppHandle) -> Result<(), ShellCommandError> {
    Err(ShellCommandError::devtools_disabled())
}

/// 这个壳是否带调试能力（= 编译期有没有 `devtools` feature）。
///
/// 前端据此决定**要不要显示**开发者工具入口：发布壳不带这个 feature，
/// 入口不该出现（而不是出现了点一下报错）。前端那边唯一读点见
/// `src/lib/shell/desktop-shell-client.ts` 的 `devtoolsAvailable()`。
#[tauri::command]
fn devtools_available() -> bool {
    cfg!(feature = "devtools")
}

/// 本壳自己的窗口此刻是否握着前台（= 用户在启动期还没有让出前台）。
///
/// 启动页在启动期一直待在用户眼皮底下：只要他没动手切走，前台就还在本壳的某个
/// 窗口上。问的是**本进程的窗口**，不是「双击入口还在不在前台」——入口在前台
/// 只说明用户刚点过启动，那时启动页还没出现，回答不了「几十秒后他还在不在」。
///
/// 不区分是哪一个窗口：启动页 / 主窗 / 壳内 ComfyUI 页签，对用户都是「这个应用」。
fn shell_owns_foreground(app: &tauri::AppHandle) -> bool {
    app.webview_windows()
        .values()
        .any(|win| win.is_focused().unwrap_or(false))
}

/// 把应用窗口（main）显示出来，并按需决定抢不抢前台。
///
/// 判据只有一条：**用户在启动期有没有手动让出前台**。启动要几十秒，用户完全
/// 可能在这段时间切去别的窗口干活。启动页会一直待在他眼皮底下——只要他没动手
/// 切走，前台就还在本壳的窗口上，那就是「他还在等这个应用」，加载完成必须把前台
/// 真的给他（只丢进任务栏的观感就是「点了启动，窗口自己在后台待着」）；只有前台
/// 已经换成别人的窗口（他手动让出了前台）才「只显示、不激活」：窗口安静地出现在
/// 任务栏，他处理完手上的事自己点开。任务栏按钮与常驻托盘就是入口——ISSUE #3562
/// 起**不再请求任务栏闪烁**：那一下红色高亮会被自动路径的重复显示反复点燃，用户
/// 读到的是「后台莫名在闪」。
///
/// 三种情况给前台，其余一律「只显示」：
/// 1. `request_focus`——调用方的显式意图（托盘「打开主界面」、二次启动的单实例
///    回调），这类场景用户就是想看它；
/// 2. `AppState.foreground`——外部经 `COMFYAPP_FOREGROUND` 注入（脚本 / 终端
///    调用），判据是「显式冷启动 / 用户再次唤起运行中的实例」；双击启动不注入
///    （见 shell_launch::decide_front_when_self_launched）；
/// 3. 采样这一刻前台仍在本壳自己的窗口上（`!user_yielded`）——用户就守在启动页
///    前面等它。
///
/// **不再无条件调 `set_focus()` 试探**（ISSUE #359 回归的直接原因）：交接时
/// `show()` 若带激活语义，Windows 会把主窗当成「新窗口」**自己放行前台**——
/// `set_focus()` 必成功，用户的「别打断我」策略被架空。现在主窗以 `focused(false)`
/// 创建（首次 `show()` 走 `SW_SHOWNOACTIVATE`，不向前台要焦点），前台归属只按
/// 上面三条判据在**显示之前**采样决定。
fn show_main_window_without_focus(app: &tauri::AppHandle, request_focus: bool) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let state = app.try_state::<AppState>();
    let _ = state.as_ref().map(|s| s.note_show_attempt());

    /* 自动交接只允许发生一次（ISSUE #3562）。
     *
     * 页面导航 Finished、150s 安全网、无启动页兜底都会走到这里，而窗口的
     * `show()` 在 Windows 上是 SW_SHOW —— 对**已经可见**的窗口同样带激活语义、
     * 会把它提到 Z 序最前。启动完成后任何一次重放，用户看到的就是「我切去别的
     * 应用，几秒后它又弹出来盖住我正在用的窗口」。窗口显示过之后，显隐只归用户
     * 操作：任务栏 / 托盘 / 二次启动（这些都带 request_focus = true）。 */
    let already_shown = state.as_ref().map(|s| s.is_main_shown()).unwrap_or(false);
    if already_shown && !request_focus {
        // 计数 + 结构化日志都在 AppState 里：交接完成后每多一次都是「被重放」的证据。
        let _ = state.as_ref().map(|s| s.note_auto_show_skipped());
        return;
    }

    let first_show = state.as_ref().map(|s| s.mark_shown()).unwrap_or(false);
    let configured = state.as_ref().map(|s| s.foreground()).unwrap_or(false);
    /* 「用户手动让出前台」在采样这一刻就是「前台已经不是本壳的窗口了」。
     *
     * 采样必须早于下面任何窗口动作：`show()` 之后 Windows 可能自己把前台放给刚
     * 冒出来的主窗（交接瞬间把主窗当「新窗口」放行），那时再问就分不清「用户还在
     * 等」与「系统自己给的」——这条也正是复核进程（win32-window-focus.py）在窗口
     * 显示**之后**才采样、因而只能给出「还回去」那套结论的原因。
     *
     * 「启动期一次都没拿到前台」（系统当时拒了 set_focus）同样算成让出：那种情形
     * 下这里再 set_focus 也会被前台锁定拦下，给用户的结果与「只显示」一致。 */
    let user_yielded = !shell_owns_foreground(app);
    let activate = request_focus || configured || !user_yielded;

    /* 首次显示这一刻才套用「上一次运行的窗口几何」（尺寸 / 位置 / 最大化）。
     *
     * 为什么不是让窗口状态插件在「窗口就绪」时套用（见 build_window_state_plugin
     * 的 skip_initial_state）：插件的 `maximized` 分支是 `window.maximize()`，
     * Windows 上它自带显示语义 —— 对一个**还该隐藏**的主窗调它，就是把窗口显示
     * 出来（实测启动期整屏闪一下）。放在这一行则窗口本来就要显示，最大化不再有
     * 副作用；而且位置 / 尺寸是在显示之前设好的，窗口一出现就在记忆的位置上，
     * 不会先冒出来再挪。 */
    if first_show {
        apply_saved_main_window_state(&win);
    }

    /* 只对「确实需要改变可见状态」的那一档发窗口动作（ISSUE #3562）：已可见的
     * 窗口再走一次 show 就是重复激活 + 重绘，托盘唤起因此发卡，还会把用户正在
     * 用的应用盖住。最小化的窗口仍要先 unminimize（SW_RESTORE 自带显示语义），
     * 之后不必再 show。 */
    let minimized = win.is_minimized().unwrap_or(false);
    let visible = win.is_visible().unwrap_or(false);
    if minimized {
        if let Err(e) = win.unminimize() {
            log::warn!("[ComfyAPP] unminimize main window failed: {:?}", e);
        }
    } else if !visible {
        if let Err(e) = win.show() {
            log::warn!("[ComfyAPP] show main window failed: {:?}", e);
        }
    }

    let focused_after_show = win.is_focused().unwrap_or(false);
    // 纯诊断状态：窗口曾以「不抢前台」的方式出现、用户还没看过（见 AppState）。
    let keep_attention = !activate && !focused_after_show;
    if let Some(s) = state.as_ref() {
        s.set_attention(keep_attention);
    }

    if activate {
        // 已经聚焦就不必再发一次前台请求；只有确实没拿到前台时才争取一次。
        if !focused_after_show {
            let _ = win.set_focus();
        }
        if win.is_focused().unwrap_or(false) {
            /* 窗口真的到前台了：把可能残留的闪烁收掉。tao 的 Windows 实现里
             * request_user_attention(None) = FlashWindowEx(FLASHW_STOP)；此前壳只请求
             * 「闪 4 次」、从不停止，自动路径的重复显示还会一次次重新点燃它 ——
             * 就是 #3562 里「后台莫名红色闪烁」。 */
            let _ = win.request_user_attention(None);
            if let Some(s) = state.as_ref() {
                s.set_attention(false);
                s.note_focus_granted();
            }
            log::info!(
                "[ComfyAPP] main window activated \
         (request={} configured={} user_yielded={} first={})",
                request_focus,
                configured,
                user_yielded,
                first_show
            );
        } else {
            log::warn!(
                "[ComfyAPP] main window shown, foreground request not granted \
         (request={} configured={} user_yielded={})",
                request_focus,
                configured,
                user_yielded
            );
            if let Some(s) = state.as_ref() {
                s.set_attention(true);
            }
            // 不再补闪烁：任务栏按钮与常驻托盘已经是稳定的「应用在这里」入口。
        }
        return;
    }

    log::info!(
        "[ComfyAPP] main window shown without stealing focus \
     (user_yielded={} focused_after_show={} first={})",
        user_yielded,
        focused_after_show,
        first_show
    );
    // 不抢前台这一档不再请求任务栏闪烁（ISSUE #3562）：窗口安静地留在任务栏。
}

/// 校验 ComfyUI 窗口目标地址：只允许回环 http(s) 地址，避免可信壳内打开任意外站。
fn allowed_comfyui_url(url: &str) -> Result<tauri::Url, ShellCommandError> {
    let parsed: tauri::Url = url
        .parse()
        .map_err(|_| ShellCommandError::invalid_url(format!("非法 ComfyUI 地址：{}", url)))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(ShellCommandError::unsupported_url_scheme(format!(
            "仅支持 http(s) 地址：{}",
            url
        )));
    }
    let host = parsed.host_str().unwrap_or_default();
    if !is_loopback_host(host) {
        return Err(ShellCommandError::invalid_url(format!(
            "仅允许打开回环地址的 ComfyUI 页面：{}",
            url
        )));
    }
    Ok(parsed)
}

/// 桌面壳内打开 ComfyUI：把运行中的 ComfyUI 网页界面放进 Tauri 壳的独立
/// 窗口（label="comfyui"）里打开，而不是拉起系统浏览器——相当于一个常驻的
/// 「壳内子页签」。已有该窗口则聚焦，地址变化（重启后端口偏移）时重新导航；
/// 否则新建。仅当检测到运行在 Tauri 壳内时前端才调用本命令；浏览器 / dev
/// 模式继续走 Node 端 openUrlInBrowser（见 open-in-browser.ts）。
#[tauri::command]
fn open_comfyui_window(app: tauri::AppHandle, url: String) -> Result<String, ShellCommandError> {
    let parsed = allowed_comfyui_url(&url)?;
    // 已有窗口：聚焦；目标地址变化则重新导航（重启可能换端口）。
    if let Some(win) = app.get_webview_window("comfyui") {
        let current = win.url().map(|u| u.to_string()).unwrap_or_default();
        if current != url {
            // 导航失败必须返回错误，不能让前端/用户误以为已切到新地址。
            win.navigate(parsed.clone()).map_err(|e| {
                ShellCommandError::navigate_failed(format!(
                    "ComfyUI 窗口导航失败（仍停在旧页 {}，目标 {}）：{:?}",
                    current, url, e
                ))
            })?;
        }
        // 同主窗：最小化时 show() 不还原，先 unminimize 再显示/聚焦。
        if win.is_minimized().unwrap_or(false) {
            let _ = win.unminimize();
        }
        let _ = win.show();
        let _ = win.set_focus();
        return Ok(format!("已在壳内打开 ComfyUI（{}）", url));
    }
    tauri::WebviewWindowBuilder::new(&app, "comfyui", tauri::WebviewUrl::External(parsed))
        .title("ComfyUI")
        .inner_size(1280.0, 800.0)
        .min_inner_size(900.0, 600.0)
        .center()
        .resizable(true)
        .build()
        .map_err(|e| {
            ShellCommandError::window_build_failed(format!("打开 ComfyUI 窗口失败：{:?}", e))
        })?;
    Ok(format!("已在壳内打开 ComfyUI（{}）", url))
}

/// 「host:port 此刻能否在 1s 内建立 TCP 连接」（ISSUE #4213）。
///
/// 无超时的 `TcpStream::connect` 在端口被防火墙 DROP 时按系统默认 SYN 重试
/// 阻塞十几秒，而两个调用点一个在**主线程**的页面加载回调、一个在就绪看护
/// 线程——前者被冻住就是整个壳卡死。解析出的**每个**地址都试到连通为止
/// （`localhost` 会同时解析出 ::1 与 127.0.0.1，服务可能只绑其中一支，
/// 见 ISSUE #4328）。
fn tcp_probe(host: &str, port: u16) -> bool {
    use std::net::ToSocketAddrs;
    let Ok(addrs) = (host, port).to_socket_addrs() else {
        return false;
    };
    // 逐个尝试**全部**解析地址（ISSUE #4328）：`localhost` 在 Windows 上常把 ::1
    // 排在前面，而 dev server 只绑 127.0.0.1 —— 只试第一个地址会把「服务在 IPv4
    // 上好好的」判成不可达，交换窗口被错误中止、启动页永远停在「服务已就绪」。
    // 每个地址仍带 1s 超时（ISSUE #4213，不冻结主线程）；回环主机最多两个地址，
    // 拒连是立即失败，最坏也就 2s。
    for addr in addrs {
        if TcpStream::connect_timeout(&addr, Duration::from_millis(1000)).is_ok() {
            return true;
        }
    }
    false
}

/// 目标 URL 的 host:port 当前能否建立 TCP 连接。
/// 交换窗口前的二次校验依据：WebView2 对「导航失败」（连接被拒/超时）同样会
/// 触发 on_page_load(Finished)，页面内嵌 Edge 错误页且 URL 仍是 http://，
/// 单看事件参数无法区分加载成功与否，必须实际探测端口。
fn url_reachable(url: &tauri::Url) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };
    if host.is_empty() {
        return false;
    }
    match url.port_or_known_default() {
        Some(port) => tcp_probe(host, port),
        None => false,
    }
}

/// [`tcp_probe`] 的**有界等待**形态（ISSUE #4336）：解析（`to_socket_addrs`）+
/// 连接整体丢进一次性后台线程，调用方只做有上限的等待，到点按「不可达」放手。
///
/// 为什么需要它：`to_socket_addrs` 是**无超时的阻塞解析**。探测目标通常是
/// `127.0.0.1`/`localhost`（命中 hosts，瞬回），但应用地址可被 `COMFYAPP_DEV_URL`
/// 注入任意主机名——一旦走真实 DNS 且解析卡住，调用线程就冻在系统调用上；
/// 主线程调用点（页面加载回调）冻住 = 整个壳无响应。预算到点后探测线程
/// 随后自行结束（DNS 终有系统级超时），主线程不再陪冻。
///
/// 起不了线程（极端资源紧张）按「不可达」回答：调用方对 false 的处置
/// （不交换窗口 / 进重导航循环）都是安全的重试，不会误判成「服务已就绪」。
fn tcp_probe_bounded(host: &str, port: u16, budget: Duration) -> bool {
    let (tx, rx) = std::sync::mpsc::channel();
    let host = host.to_string();
    let spawned = std::thread::Builder::new()
        .name("comfyapp-tcp-probe".into())
        .spawn(move || {
            let _ = tx.send(tcp_probe(&host, port));
        });
    match spawned {
        Ok(_) => rx.recv_timeout(budget).unwrap_or(false),
        Err(_) => false,
    }
}

/// [`tcp_probe_bounded`] 的 URL 形态：解析 host/port 后走同一探测。
/// 后台线程里的调用点（重导航循环 / 就绪看护）继续用 [`url_reachable`]，
/// 不必多付一线程；**主线程**调用点一律走这里（ISSUE #4336）。
fn url_reachable_bounded(url: &tauri::Url, budget: Duration) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };
    if host.is_empty() {
        return false;
    }
    match url.port_or_known_default() {
        Some(port) => tcp_probe_bounded(host, port, budget),
        None => false,
    }
}

/// main 窗口加载到错误页后的重导航循环：每 2s 探测一次应用地址，恢复可达后
/// 重新导航。启动期最多约 3 分钟（覆盖 150s 安全网）；交接后本地服务退出时
/// 给 30 分钟，让外部重启 / 自愈重启后的服务能自动带回应用页。RENAVIGATING
/// 防止多次 Finished 事件触发重复循环。
static RENAVIGATING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn spawn_renavigate(handle: tauri::AppHandle, url: tauri::Url, stop_when_splash_gone: bool) {
    use std::sync::atomic::Ordering;
    if RENAVIGATING.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Err(e) = register_remote_capability(&handle, url.as_str()) {
        log::warn!("[ComfyAPP] 重导航前注册远程 capability 失败（{url}）：{e}");
    }
    // 置位给启动页看（ISSUE #4328）：循环期间启动页把「服务已就绪，正在加载
    // 应用…」翻成可见的失败/重试态，不再无声地等。退出（成功 / 预算耗尽 /
    // 启动页已关）时必须清除，状态才回到常规进度。
    if let Some(s) = handle.try_state::<AppState>() {
        s.set_renavigating(true);
    }
    std::thread::spawn(move || {
        log::warn!(
            "[ComfyAPP] 应用地址在交换窗口时不可达，进入重导航循环：{}",
            url
        );
        // 启动期 180s 覆盖 150s 安全网；交接后服务可能稍后才被外部拉起，预算
        // 放宽到 30 分钟，但每拍仍只做一次回环 TCP 探测，成本可控。
        let budget = if stop_when_splash_gone {
            Duration::from_secs(180)
        } else {
            Duration::from_secs(1800)
        };
        let mut clock = poll_clock::PollClock::new(budget, Duration::from_secs(2));
        while !clock.expired() {
            clock.tick();
            if handle
                .try_state::<AppState>()
                .map(|s| s.is_abandoned())
                .unwrap_or(false)
            {
                break;
            }
            if handle.get_webview_window("main").is_none() {
                break;
            }
            // 启动页已关闭（安全网强制交换 / 用户退出）则无需再重试
            if stop_when_splash_gone && handle.get_webview_window("splash").is_none() {
                break;
            }
            if url_reachable(&url) {
                if let Some(m) = handle.get_webview_window("main") {
                    /* 恢复成功才离开循环；失败留读数并留在循环里等下一拍重试（#4425）：
                     * 此前 `let _` 吞掉结果还 break，恢复动作失败后主窗停在错误页，
                     * 只能等安全网强制交接（可能交的还是错误页）。 */
                    match m.navigate(url.clone()) {
                        Ok(_) => break,
                        Err(e) => log::warn!("[ComfyAPP] 重导航失败，下一拍重试：{e}"),
                    }
                }
            }
        }
        RENAVIGATING.store(false, Ordering::SeqCst);
        if let Some(s) = handle.try_state::<AppState>() {
            s.set_renavigating(false);
        }
    });
}

/// 去掉 ANSI 转义序列（ESC + 参数字节 + 字母终止符），PowerShell 日志里
/// 可能写入颜色码，启动页日志面板只应显示纯文本。
fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            for nc in chars.by_ref() {
                if nc.is_ascii_alphabetic() {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// 读文件尾部 `max_bytes` 字节：`seek` 到尾部再读，不整读文件。
///
/// 日志追加不轮转、跨运行累积，而启动页面板每 800ms 轮询一次 ——
/// `std::fs::read` 整文件读入的成本随历史线性变贵。返回
/// `(字节, 是否发生了截断)`，截断时调用方照旧丢弃不完整的首行。
fn read_tail_bytes(path: &std::path::Path, max_bytes: usize) -> Option<(Vec<u8>, bool)> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = std::fs::File::open(path).ok()?;
    let len = file.metadata().ok()?.len() as usize;
    let truncated = len > max_bytes;
    let start = if truncated { len - max_bytes } else { 0 };
    file.seek(SeekFrom::Start(start as u64)).ok()?;
    let mut buf = Vec::with_capacity(len - start);
    file.read_to_end(&mut buf).ok()?;
    Some((buf, truncated))
}

/// 读取日志文件尾部：max_bytes 截断 + max_lines 限行，去 ANSI，失败返回 None。
fn tail_log_file(path: &std::path::Path, max_bytes: usize, max_lines: usize) -> Option<String> {
    let (data, truncated) = read_tail_bytes(path, max_bytes)?;
    if data.is_empty() {
        return Some(String::new());
    }
    let text = String::from_utf8_lossy(&data);
    let plain = strip_ansi(&text);
    let mut lines: Vec<&str> = plain
        .lines()
        .map(str::trim_end)
        // PowerShell Transcript 会把每秒一次的健康检查超时原样灌进日志
        //（PS>TerminatingError(...)），对「执行到哪一步」毫无信息量，直接滤掉
        .filter(|l| !l.starts_with("PS>TerminatingError"))
        .collect();
    if truncated && !lines.is_empty() {
        lines.remove(0); // 丢弃被截断的不完整首行
    }
    if lines.len() > max_lines {
        lines = lines[lines.len() - max_lines..].to_vec();
    }
    Some(lines.join("\n"))
}

/// 读取日志文件，只返回最后一个 `marker` 之后的尾部行。
///
/// 找不到 marker 时退回普通 `tail_log_file` 行为，避免首次上线 marker 前日志空白。
fn tail_log_file_since_marker(
    path: &std::path::Path,
    marker: &str,
    max_bytes: usize,
    max_lines: usize,
) -> Option<String> {
    // 只读尾部（ISSUE #4212）：本命令被启动页每 800ms 轮询、跑在主线程，整文件
    // 读入的成本随历史线性变贵。会话标记若落在尾部窗口之前，max_bytes / max_lines
    // 的双重截断会把结果收敛到同一条尾部；marker 在窗口内时照常精确命中。
    let (data, truncated) = read_tail_bytes(path, max_bytes)?;
    if data.is_empty() {
        return Some(String::new());
    }
    let text = String::from_utf8_lossy(&data);
    let plain = strip_ansi(&text);
    let lines: Vec<&str> = plain
        .lines()
        .map(str::trim_end)
        // PowerShell Transcript 会把每秒一次的健康检查超时原样灌进日志
        //（PS>TerminatingError(...)），对「执行到哪一步」毫无信息量，直接滤掉
        .filter(|l| !l.starts_with("PS>TerminatingError"))
        .collect();

    // 找最后一个会话标记；找不到时按原 tail_log_file 逻辑取尾部。
    let start = lines
        .iter()
        .rposition(|l| l.contains(marker))
        .map(|i| i + 1)
        .unwrap_or_else(|| {
            // 尾读的首行可能是被截断的残行（无 marker 锚定时没有别的方式丢掉它）。
            let first = usize::from(truncated && !lines.is_empty());
            let usable_len = lines.len() - first;
            first + usable_len.saturating_sub(max_lines)
        });

    if start >= lines.len() {
        return Some(String::new());
    }
    let mut selected = &lines[start..];
    if selected.len() > max_lines {
        selected = &selected[selected.len() - max_lines..];
    }
    let mut joined = selected.join("\n");
    if joined.len() > max_bytes {
        // 字节偏移回退到字符边界：日志正文含中文（3 字节/字），cut 落进多字节
        // 字符中间时 `joined[cut..]` 会当场 panic（ISSUE #4212，启动页每 800ms
        // 轮询这条命令）。
        let mut cut = joined.len() - max_bytes;
        while cut > 0 && !joined.is_char_boundary(cut) {
            cut -= 1;
        }
        // 从截断点向后找到第一个换行符，避免首行残缺
        let next_newline = joined[cut..].find('\n').map(|i| cut + i + 1).unwrap_or(cut);
        joined = joined[next_newline..].to_string();
    }
    Some(joined)
}

/// 「项目根是怎么找的、找过哪些地方」一段可读的过程说明。
///
/// 存在的理由：`项目根未推导出来` 这句话本身**不可行动** —— 用户（与贴图报障的人）
/// 需要知道壳试过哪儿、以及「什么样才算检出」，才能判断自己是「把 exe 挪走了」还是
/// 「检出缺文件」。旧提示只说「请确认 app.exe 位于项目根的 src-tauri/target/release/ 下」，
/// 而那句话正是用户当时**已经**在做的事（ISSUE #784 手验反馈：反复出现同一句提示、
/// 每次都指回原点）。
fn project_root_search_hint() -> String {
    let mut parts: Vec<String> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        parts.push(format!("exe 位置：{}", exe.display()));
    }
    if let Ok(cwd) = std::env::current_dir() {
        parts.push(format!("当前目录（仅诊断，不参与判定）：{}", cwd.display()));
    }
    parts
        .push("检出的标志是两个文件同时存在：package.json 与 scripts/dev-launcher.mjs".to_string());
    format!("（{}）", parts.join("；"))
}

/// 一条日志都取不到时的「按顺序看这里」清单。
///
/// 判据是**文件在不在**，不是「该看哪一份」的经验之谈：把存在的那几份一一列出来
/// 并标出路径，用户（以及贴图报障的人）照着走就能拿到现场。全都不在时说明
/// 「这一层的日志都还没落地」，并点出**最可能的原因**（项目根没推出来 / 壳太旧）。
///
/// `logHintLines()`（Node 侧 `src/lib/shell/launch-diagnostics.ts`）是同一份清单的
/// Node 实现，两侧的候选路径必须一致 —— Node 侧的单测锁住那份。
fn no_log_guidance(root: &str) -> String {
    let mut lines = vec!["（暂无日志。）".to_string()];
    if root.is_empty() {
        lines.push("根因指向项目根：壳没能推导出项目根（三处候选都没命中本检出）。".to_string());
        lines.push(project_root_search_hint());
        lines.push(
            "项目根是编排器路径、日志目录与端口推导的共同锚点；推不出来时上述路径全都无处可写。"
                .to_string(),
        );
        return lines.join("\n");
    }
    lines.push(format!("项目根：{root}"));
    lines.push("按顺序看这几处（存在哪份就先看哪份）：".to_string());
    let candidates = [
        (
            "壳侧编排链路（壳自己写的，启动期最先有内容）",
            shell_launch::launch_log_path(root),
        ),
        ("壳日志（release）", shell_launch::shell_log_path(root)),
        (
            "编排日志（编排器起来后才有）",
            shell_launch::launcher_dir(root).join("dev-launcher.log"),
        ),
        (
            "编排错误输出",
            shell_launch::launcher_dir(root).join("dev-launcher-stderr.log"),
        ),
        ("启动状态文件", shell_launch::status_file_path(root)),
    ];
    let mut found = 0usize;
    for (label, path) in candidates {
        let exists = path.is_file();
        if exists {
            found += 1;
        }
        lines.push(format!(
            "  {} {}：{}",
            if exists { "●" } else { "○" },
            label,
            path.display()
        ));
    }
    if found == 0 {
        lines.push(
            "以上一处都还没落地：说明壳侧编排还没走到写日志那一步。请重编壳后重试：\
       cd src-tauri && cargo build --release --features custom-protocol"
                .to_string(),
        );
    }
    lines.join("\n")
}

/// 启动编排器的日志在文件被占用时会回退改名，以 sentinel
/// log/current/launcher/dev-launcher-current.txt 指向的真实文件为准；附带 stderr 尾部、
/// 壳自持日志与**壳侧编排链路日志**（`log/current/launcher/shell-launch.log`，启动期
/// 最先有内容的一份，见 §1.5.1），启动卡住时用户能直接在启动页看到
///「执行到哪一步 / 卡在哪里」。
///
/// async 形态（ISSUE #4272）：启动页每 800ms 轮询一次，不占主线程。
/// 同步文件 IO（多份尾读 + 目录枚举）落在**阻塞线程池**而非 tokio worker
/// （ISSUE #4335）——常驻轮询叠加阻塞 IO 会周期性占用 async worker。
#[tauri::command]
async fn get_launch_log(state: tauri::State<'_, AppState>) -> Result<String, ShellCommandError> {
    let root = state.project_root();
    if root.is_empty() {
        // 项目根为空时不再回一句「没设环境变量」：面板需要的是**能做点什么**，
        // 而这里能说的是「壳推不出项目根」，以及唯一有效的动作（见 noLogGuidance
        // 的同名分支）。返回文本而不是 Err —— 面板把两者都渲染成一行，但前者
        // 至少把根因写出来了。
        return Ok(no_log_guidance(""));
    }
    // 同步文件 IO（多份日志尾读 + 目录枚举）挪进**阻塞线程池**（ISSUE #4335）：
    // 本命令被启动页 800ms 常驻轮询，留在外层 async 体里就等于周期性占用
    // tokio worker 做阻塞 IO；对调用方这里仍是异步等待，主线程同样不沾。
    tauri::async_runtime::spawn_blocking(move || collect_launch_log(&root))
        .await
        .map_err(|e| ShellCommandError::task_failed(format!("启动日志读取任务失败：{e}")))
}

/// 只读**其中一份**日志（ISSUE #6084：面板按份切换后，每份单独一屏）。
///
/// 存在的理由是读数成本，不是界面偏好：`get_launch_log` 每轮要把五份日志尾
/// 全读一遍（多份 seek + 目录枚举），而用户点了「壳日志」那一屏之后，
/// 其余四份他一个字都看不到。按份读把常驻轮询的成本压到一份文件。
///
/// `id` 取自面板段头的 `[#id]`（页面不会自己编 id）；不认识 / 这一轮这份还没
/// 落地 ⇒ 回空串（面板据此显示「这一份暂时没有内容」，而不是报错）。
#[tauri::command]
async fn get_launch_log_section(
    state: tauri::State<'_, AppState>,
    id: String,
) -> Result<String, ShellCommandError> {
    let root = state.project_root();
    if root.is_empty() {
        return Ok(String::new());
    }
    tauri::async_runtime::spawn_blocking(move || {
        launch_log_sections(&root)
            .iter()
            .find(|section| section.id == id)
            .map(render_launch_log_section)
            .unwrap_or_default()
    })
    .await
    .map_err(|e| ShellCommandError::task_failed(format!("启动日志读取任务失败：{e}")))
}

/// [`get_launch_log`] 的同步主体：多份日志尾读 + 目录枚举 + 拼面板文本。
/// 只做 IO 与文本，不关心调用线程——由命令层决定跑在哪（ISSUE #4335 起
/// 跑在阻塞线程池）。
fn collect_launch_log(root: &str) -> String {
    let sections = launch_log_sections(root);
    // 一条都没读到时，把壳在启动那一刻写下的报告附上（`startup_report()` 与
    // 日志里那份同源）。原由：编排器写自己的 `launch-status.json` 时会把壳的快照
    // （含 diagnostics.projectRoot 与这份报告）整份顶掉，而它写第一份日志之前，
    // 磁盘上确实一份日志都没有 —— 那段窗口期里「这条日志读不到」的现场就只剩
    // 这一份报告（项目根 / 编排脚本在不在 / 依赖门禁 / 端口 / 各日志路径）。
    if sections.is_empty() {
        let report =
            shell_launch::startup_report_section(root, "（读不到日志，这是壳接手时的快照）");
        // 「没了」这一步必须给出**下一步做什么**，否则用户唯一能做的就是把屏幕
        // 截图发出来（手验反馈正是如此）。
        return format!("{}\n\n{}", report, no_log_guidance(root));
    }
    sections
        .iter()
        .map(render_launch_log_section)
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// 日志面板里**一份日志**的位置：段头的 `title` 与取它的 `body`。
///
/// 段是「一份文件」不是「一块文本」：面板要按份切换（每份单独一屏 + 全部一屏，
/// ISSUE #6084），而切换按钮只有这一份清单可依 —— 页面自己按 `─ … ─` 行去切
/// 是在解析文案，改一次段名就静默错一次。
struct LaunchLogSection {
    id: &'static str,
    title: String,
    body: String,
}

/// 面板里的段清单（**顺序即显示顺序**）。
///
/// `id` 同时是三处约定的锚点：段头带 `[#id]`（页面按它切「每份单独一屏」）、
/// `get_launch_log_section` 的入参（切换后只读这一段，省钱也保持滚动位置）、
/// 以及 `splash-display` 一族用例里的名字。
fn launch_log_sections(root: &str) -> Vec<LaunchLogSection> {
    let log_dir = shell_launch::launcher_dir(root);
    let mut sections: Vec<LaunchLogSection> = Vec::new();
    push_launcher_log(&mut sections, &log_dir);
    push_launcher_stderr_log(&mut sections, &log_dir);
    push_shell_log(&mut sections, root);
    push_nextjs_logs(&mut sections, root);
    push_shell_launch_log(&mut sections, root);
    sections
}

/// 把一份文件的尾部收成面板上的一段；取不到 / 整段空白 ⇒ 什么都不加。
fn push_tail_section(
    sections: &mut Vec<LaunchLogSection>,
    id: &'static str,
    title: String,
    tail: Option<String>,
) {
    if let Some(tail) = tail.filter(|t| !t.trim().is_empty()) {
        sections.push(LaunchLogSection {
            body: tail,
            id,
            title,
        });
    }
}

/// 启动编排器日志（`log/current/launcher/dev-launcher*.log` 那一份，本次运行）。
///
/// 名字从 `dev-launcher-current.txt` 里读（编排器每次启动写进去的指路文件）；
/// 读不到 / 指向的文件已不在 ⇒ 退回固定名 `dev-launcher.log`。
fn push_launcher_log(sections: &mut Vec<LaunchLogSection>, log_dir: &std::path::Path) {
    let dev_log = std::fs::read_to_string(log_dir.join("dev-launcher-current.txt"))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && std::path::Path::new(s).is_file())
        .unwrap_or_else(|| {
            log_dir
                .join("dev-launcher.log")
                .to_string_lossy()
                .into_owned()
        });
    let dev_log_name = std::path::Path::new(&dev_log)
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "dev-launcher.log".to_string());
    let tail = tail_log_file(std::path::Path::new(&dev_log), 16 * 1024, 160);
    push_tail_section(
        sections,
        "launcher",
        format!("启动编排日志（{}）", dev_log_name),
        tail,
    );
}

/// 编排器的 stderr（`dev-launcher-stderr.log`）。
///
/// 这份是追加不轮转的固定名文件，会累积历次启动。壳在每次启动时先往里写会话
/// 标记，这里只取最后一个标记之后的行，保证面板只显示本次启动的 stderr。
fn push_launcher_stderr_log(sections: &mut Vec<LaunchLogSection>, log_dir: &std::path::Path) {
    let tail = tail_log_file_since_marker(
        &log_dir.join("dev-launcher-stderr.log"),
        shell_launch::SESSION_START_MARKER,
        4 * 1024,
        60,
    );
    push_tail_section(
        sections,
        "launcher-stderr",
        "错误输出（dev-launcher-stderr.log）".to_string(),
        tail,
    );
}

/// 壳自持日志（release 落 `log/current/shell/shell.log`；dev 由 launcher 重定向
/// stderr，不产生此文件）。
///
/// 启动期壳的导航 / 看门狗 / 侧车诊断都经 `log::` 打到这份文件，正式版壳脱离
/// launcher（standalone 双击）崩溃时仍有可查日志。它同样是追加不轮转，靠会话标记
/// 只取本次启动；dev 模式下取不到标记会退回空切片，不影响其它段。
fn push_shell_log(sections: &mut Vec<LaunchLogSection>, root: &str) {
    let tail = tail_log_file_since_marker(
        &shell_launch::shell_log_path(root),
        shell_launch::SESSION_START_MARKER,
        8 * 1024,
        120,
    );
    push_tail_section(
        sections,
        "shell",
        "壳日志（log/current/shell/shell.log）".to_string(),
        tail,
    );
}

/// 服务自身的输出（Next dev server 原始 stdout / stderr）。
///
/// **编排器日志答不了「服务说了什么」**：dev server 的输出被 `spawnInGroup` 直接
/// 重定向成文件描述符，没有 pipe、没有 tee，因此它既不进编排器 stdout、也就不在
/// `[orchestrator] …` 那一路里。`▲ Next.js` 横幅、编译与路由日志、首次编译的报错
/// 全在这两份文件里 —— 「启动卡在哪」的第一现场常常正是它们。
///
/// 取**本次运行**的最新一份（按 mtime，不是文件名序，见 `latest_prefixed_log`）：
/// `current/` 每次运行结束整目录归档清空，因此该目录内的都属于本次运行。
fn push_nextjs_logs(sections: &mut Vec<LaunchLogSection>, root: &str) {
    let nextjs_dir = shell_launch::nextjs_log_dir(root);
    // 段 id 就是按钮认的那一串：`nextjs-stdout` / `nextjs-stderr`。
    for (id, label, prefix) in [
        (
            "nextjs-stdout",
            "服务输出（Next.js stdout）",
            "nextjs-stdout-",
        ),
        (
            "nextjs-stderr",
            "服务错误输出（Next.js stderr）",
            "nextjs-stderr-",
        ),
    ] {
        let Some(path) = shell_launch::latest_prefixed_log(&nextjs_dir, prefix) else {
            continue;
        };
        let tail = tail_log_file(&path, 12 * 1024, 120);
        let name = path
            .file_name()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| prefix.to_string());
        push_tail_section(
            sections,
            id,
            format!("{}（log/current/nextjs/{}）", label, name),
            tail,
        );
    }
}

/// 壳侧的编排链路日志（`log/current/launcher/shell-launch.log`）。
///
/// **这是启动期最先有内容的一份**——它由壳自己落，不依赖编排器起来（编排器写的
/// 三份日志在「壳已接手、编排器还没写」的窗口期全是空的，正是手验反馈里「暂时读
/// 不到日志」的现场）。放在最后一段是因为它信息密度最高（启动报告 + 编排器输出）。
///
/// 这份日志是追加写的，会累积历次启动。壳在每次启动时先写一行会话标记，这里只取
/// 最后一个标记之后的行，保证面板只显示本次启动相关的内容。
fn push_shell_launch_log(sections: &mut Vec<LaunchLogSection>, root: &str) {
    let tail = tail_log_file_since_marker(
        &shell_launch::launch_log_path(root),
        shell_launch::SESSION_START_MARKER,
        16 * 1024,
        200,
    );
    push_tail_section(
        sections,
        "shell-launch",
        "壳侧编排链路（log/current/launcher/shell-launch.log）".to_string(),
        tail,
    );
}

/// 段 ⇒ 面板上的那一段文本（段头 + 正文）。
///
/// 段头写成 `─ 标题 [#id] ─`：`#id` 是**机器读得出来的唯一锚点**（页面按它切
/// 「每份单独一屏」，人也能照着它去提「哪一份日志」）。分隔符沿用旧面板的
/// `─` 形式，段头着色（`logLineClass` 的 `log-section`）在页面侧原样兼容。
fn render_launch_log_section(section: &LaunchLogSection) -> String {
    format!("─ {} [#{}] ─\n{}", section.title, section.id, section.body)
}

/// 段头里的机器可读锚点（`─ 标题 [#id] ─` 中的 `id`）。
///
/// **消费方是页面**（`parseSectionId`，同一条判据）：切「全部 / 每份一屏」发生在
/// 启动页那侧，壳只负责把 `id` 写进段头。本函数因此只服务本模块的用例 ——
/// 它守的是那条契约（段头写得出来、id 认得回去），不是生产路径；放进生产面
/// 会让 `cargo clippy -- -D warnings` 判它 never used。
///
/// 两处都**只看行首那一长串「─ 」之后到第一个 `]` 为止**：段头末尾还有个收尾的
/// `─`，拿「整行以 `]` 结尾」去认会永远认不出来；而整行扫 `[#` 又会让正文里
/// 带方括号的一行把一段日志切成两半。
#[cfg(test)]
fn section_id_of(line: &str) -> Option<&str> {
    let trimmed = line.trim_start();
    let rest = trimmed.strip_prefix('─')?;
    let start = rest.find("[#")? + 2;
    let end = rest[start..].find(']')? + start;
    let id = rest[start..end].trim();
    if id.is_empty() {
        None
    } else {
        Some(id)
    }
}

/// 启动页「服务端动态」：等待服务就绪的窗口期里，**服务进程自己**正在做什么
/// （ISSUE #4431）。进度条那一路（launch-status.json 的 phase / timings）只能给
/// 「编排器走到哪一段」——最长的一段「等待服务就绪」里画面是空的，用户看到的
/// 只有一句「等待服务就绪 12.7s（进行中）」。而服务此刻在做什么，答案在服务
/// 自己的输出里（`▲ Next.js` 横幅、`✓ Ready in …`、`[comfyui-lifecycle] ComfyUI
/// 正在启动中，等待就绪…`、编译与报错行）。
///
/// 取**本次运行**最新一份 Next stdout/stderr 日志尾部（与 `get_launch_log` 的
/// 「服务输出」两段同源、同一套 mtime 判据），从后往前挑最近一条有信息量的行
/// （噪声行判据在 [`shell_launch::latest_meaningful_server_line`]）。与日志面板
/// 那条命令的差异：这里只读**一份**文件尾（8KB），启动页可以常驻轮询而不必
/// 展开整个面板。
///
/// 一条有信息量的行都没有（服务还没产出输出 / 日志未落地 / 项目根推不出）时
/// 回**空串**——启动页据此把这一行收起，而不是显示一句空话。
#[tauri::command]
async fn get_server_activity(
    state: tauri::State<'_, AppState>,
) -> Result<String, ShellCommandError> {
    let root = state.project_root();
    if root.is_empty() {
        return Ok(String::new());
    }
    // 与 get_launch_log 同一条理由：阻塞 IO 挪进阻塞线程池，不占 tokio worker。
    tauri::async_runtime::spawn_blocking(move || collect_server_activity(&root))
        .await
        .map_err(|e| ShellCommandError::task_failed(format!("服务动态读取任务失败：{e}")))
}

/// [`get_server_activity`] 的同步主体：逐份日志尾读 + 倒序挑行。
/// stdout 里挑不出（全是噪声 / 为空）再试 stderr——报错行同样是「在做什么」。
fn collect_server_activity(root: &str) -> String {
    let nextjs_dir = shell_launch::nextjs_log_dir(root);
    for prefix in ["nextjs-stdout-", "nextjs-stderr-"] {
        let Some(path) = shell_launch::latest_prefixed_log(&nextjs_dir, prefix) else {
            continue;
        };
        if let Some(tail) = tail_log_file(&path, 8 * 1024, 80) {
            if let Some(line) = shell_launch::latest_meaningful_server_line(&tail) {
                return line;
            }
        }
    }
    String::new()
}

/// 读回「应用服务为什么结束」这条记录（ISSUE #1915）。
///
/// ## 为什么这条读取必须走壳的 IPC
///
/// `GET /api/dev/last-exit` 由**应用服务自己**应答，而它正是「断开」这件事里没了的
/// 那一方 —— 服务不在，端点必然不通。于是原先只有一条读法：等它**恢复应答之后**
/// 再问（「断开时只给时刻、恢复时才给原因」），而恢复那条又常常因为「那次断开根本
/// 没留下记录」而只能说一句读不到。原因在断开那一刻其实**已经落在**
/// `run/app-service-exit.json` 里（由死的那一刻还活着的旁证人写下），读不到它
/// 纯粹是选错了通道：壳进程活得好好的，读这个文件不经过任何应用服务。
///
/// 回**文件原文**（不在 Rust 侧解析）：记录形状、成因取值与文案全在
/// `src/lib/shell/app-service-exit.ts` 一处，Rust 再解析一遍等于把同一份形状写两处。
///
/// 读不到（文件不存在 / 空的）回 `Ok(None)` 而不是 `Err`：这不是错误，而是
/// 「没有原因可讲」这一正常状态。回 `Err` 会让界面把「没原因」显示成「接口挂了」。
#[tauri::command]
fn get_app_service_exit(
    state: tauri::State<'_, AppState>,
) -> Result<Option<String>, ShellCommandError> {
    Ok(shell_launch::read_app_service_exit(&state.project_root()))
}

/// 读回「本检出的应用服务进程还活着吗」——**不经过应用服务自己**的进程外信号
/// （ISSUE #4146）。两档判据按序作答，三态语义一致（`None` 是「不知道」，不是错误）：
///
/// · 第一档（prebuilt）：读编排器落下的 `run/launcher-session.json`（PID 名单）
///   逐个查存活——判据见 `shell_launch::read_app_service_liveness`；
/// · 第二档（ISSUE #4151）：会话文件答不上、但壳持有 standalone 内嵌 server 的
///   `CommandChild` 句柄 → 按句柄存活直答（`shell_launch::liveness_from_sidecar`）。
///   分发形态没有编排器与会话文件，此前只能退回纯 HTTP 判据，#3369 的「服务忙
///   几秒被判断开」在桌包上仍会发生——壳正握着那棵树的句柄，理应由它作答。
/// · 两档都答不上（手工 `pnpm dev` / prebuilt 无 sidecar / 浏览器 / 旧壳）→
///   `Ok(None)`，前端按原行为退化；旧壳没有本命令时 invoke 报错，catch 后同样退化。
///
/// 为什么探活失败时还需要这一问：dev server 是单事件循环，同步重活会把它停走数秒，
/// 期间 HTTP 探活必然连续超时，而进程活得好好的。前端拿这个答案区分「真断开」
/// （进程没了）与「暂时无响应」（进程在、忙）——后者不再把界面翻红。
#[tauri::command]
fn get_app_service_liveness(
    state: tauri::State<'_, AppState>,
) -> Result<Option<bool>, ShellCommandError> {
    // 第一档读到结论就直接用：会话名单是编排器刚写下的当下事实，优先级恒在第二档
    // 之前。两档在运行期互斥（起 sidecar 的形态没有编排器），按序只是把「谁更权威」
    // 写明——万一将来出现两者并存的形态，这里不会静默换源。
    if let Some(alive) = shell_launch::read_app_service_liveness(&state.project_root()) {
        return Ok(Some(alive));
    }
    Ok(sidecar_liveness())
}

/// 第二档判据的数据面（ISSUE #4151）：壳手里的 sidecar 句柄在不在、死没死。
/// 三态归并（纯函数）在 `shell_launch::liveness_from_sidecar`，句柄的持有与
/// 生命周期（槽位 / Terminated 置位 / 退出回收）见 `SIDECAR` / `SIDECAR_TERMINATED`。
///
/// debug 壳不编译 sidecar 整档（`SIDECAR` / `spawn_sidecar` 都是 release-only），
/// 这一档恒为「不知道」：`tauri dev` 走 prebuilt，第一档的会话文件已覆盖。
#[cfg(not(debug_assertions))]
fn sidecar_liveness() -> Option<bool> {
    let slot = SIDECAR
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let handle_pid = slot.as_ref().map(|child| child.pid());
    let terminated = SIDECAR_TERMINATED.load(Ordering::Relaxed);
    shell_launch::liveness_from_sidecar(handle_pid, terminated, shell_launch::pid_alive)
}

#[cfg(debug_assertions)]
fn sidecar_liveness() -> Option<bool> {
    None
}

/// 关闭窗口（默认启动页）。
///
/// 与最小化一组：启动页窗口关了原生装饰（`decorations: false`），窗口按钮是
/// 启动期唯一的出口，而按钮只是「按钮」，不该因此把 core:window 的整面命令
/// 授权出去——所以这里给按钮两个自己的命令，壳侧直接操作窗口。
///
/// 它同时是 Tauri window API 那条主路径的兜底（页面侧 `win_minimize` /
/// `win_close` 探不到时给出「壳过期」的可见提示，见 docs/standards/07-日志系统.md §7.18.7）。
#[tauri::command]
fn win_close(app_handle: tauri::AppHandle) -> Result<(), ShellCommandError> {
    let Some(win) = app_handle.get_webview_window("splash") else {
        return Err(ShellCommandError::window_not_found("splash"));
    };
    win.close().map_err(|e| {
        ShellCommandError::window_operation_failed(format!("关闭启动页窗口失败: {:?}", e))
    })
}

/// 更新安装前记录回滚点：备份当前可执行文件 + 写 pending 状态。
#[tauri::command]
fn prepare_app_update(
    app_handle: tauri::AppHandle,
    target_version: String,
    previous_version: String,
) -> Result<updater_rollback::RollbackState, String> {
    updater_rollback::prepare_update(&app_handle, target_version, previous_version)
}

/// 前端确认本次启动健康后调用：清除更新回滚 pending 状态。
#[tauri::command]
fn mark_app_update_healthy(app_handle: tauri::AppHandle) -> Result<(), String> {
    updater_rollback::mark_healthy(&app_handle)
}

/// 读取更新回滚状态（设置页/诊断用）。
#[tauri::command]
fn get_app_update_rollback_state(app_handle: tauri::AppHandle) -> updater_rollback::RollbackState {
    updater_rollback::load_state(&app_handle)
}

/// 最小化窗口（默认启动页）。语义与 `win_close` 成对，见其说明。
#[tauri::command]
fn win_minimize(app_handle: tauri::AppHandle) -> Result<(), ShellCommandError> {
    let Some(win) = app_handle.get_webview_window("splash") else {
        return Err(ShellCommandError::window_not_found("splash"));
    };
    win.minimize().map_err(|e| {
        ShellCommandError::window_operation_failed(format!("最小化启动页窗口失败: {:?}", e))
    })
}

/// 启动页「收起 / 展开日志」时把窗口调到对应档位。
///
/// 为什么由壳来做而不是让页面自己调窗口 API：尺寸档位是**窗口语义**（内容多大
/// 窗口多大），常量与开窗时的 `splash_window_size` 同源——两处各写一份，改一处
/// 就会露出空白或裁掉内容。展开日志后日志面板按窗口高度撑满，单行日志也才放得开。
#[tauri::command]
fn set_splash_compact(
    app_handle: tauri::AppHandle,
    compact: bool,
) -> Result<(), ShellCommandError> {
    let Some(splash) = app_handle.get_webview_window("splash") else {
        return Err(ShellCommandError::window_not_found("splash"));
    };
    let requested = if compact {
        SPLASH_WINDOW_SIZE
    } else {
        SPLASH_WINDOW_SIZE_EXPANDED
    };
    let (width, height) = clamp_to_monitor(&app_handle, requested);
    splash
        .set_size(tauri::LogicalSize::new(width, height))
        .map_err(|e| {
            ShellCommandError::window_operation_failed(format!("调整启动页尺寸失败: {:?}", e))
        })?;
    // 只调尺寸不挪位置，窗口左边缘会留在原地、看起来往右跑；重新居中一次。
    let _ = splash.center();
    Ok(())
}

/// 生产模式：挑一个空闲端口给 standalone server（避开固定端口冲突）
#[cfg(not(debug_assertions))]
fn pick_free_port() -> u16 {
    if let Ok(listener) = TcpListener::bind("127.0.0.1:0") {
        if let Ok(addr) = listener.local_addr() {
            return addr.port();
        }
    }
    3100
}

/// sidecar 可执行文件名：**按目标平台判据**，不写死 `node.exe`。
///
/// 写死时跨平台构建会直接死在 `build.rs`：`bundle.externalBin` 声明的是
/// Tauri 的「无后缀 basename」约定，打包器按当前目标三元组补后缀去找
/// `node-<triple>[.exe]`，而 Windows 版脚本只产出 `.exe`、sidecar 解析又只
/// 拼 `node.exe` —— Linux/macOS 上两处都会落空（实测报错
/// ``resource path `binaries/node-x86_64-unknown-linux-gnu` doesn't exist``）。
/// 判据收在这一个函数里，与 scripts/build-desktop.mjs 的 sidecarFileName 同源。
#[cfg(not(debug_assertions))]
fn sidecar_binary_name() -> &'static str {
    if cfg!(windows) {
        "node.exe"
    } else {
        "node"
    }
}

/// sidecar 端口重试次数与「拉起后多久没退算成功」的 grace（ISSUE #4347）。
#[cfg(not(debug_assertions))]
const SIDECAR_PORT_ATTEMPTS: u32 = 3;
#[cfg(not(debug_assertions))]
const SIDECAR_START_GRACE: Duration = Duration::from_millis(1500);

/// 等 sidecar 的启动 grace 窗口：窗口内 [`SIDECAR_TERMINATED`] 被置位 ⇒ 拉起即退。
#[cfg(not(debug_assertions))]
fn sidecar_died_within(grace: Duration) -> bool {
    let grace_end = std::time::Instant::now() + grace;
    while !SIDECAR_TERMINATED.load(Ordering::Relaxed) {
        if std::time::Instant::now() >= grace_end {
            return false;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    true
}

/// 运行期崩溃后的自动重启上限：连续 4 次（每次退避 1s / 2s / 4s / 8s）都救不回来
/// 就停止重拉并进入终端态（写结束记录 + 启动页失败态 + 通知主窗）。健康存活超过
/// [`SIDECAR_RESTART_STABLE_MS`] 才把失败计数清零 —— 起来就又崩的循环不能无限重拉。
#[cfg_attr(debug_assertions, allow(dead_code))]
const SIDECAR_RESTART_ATTEMPTS: u32 = 4;
#[cfg_attr(debug_assertions, allow(dead_code))]
const SIDECAR_RESTART_BACKOFF_BASE_MS: u64 = 1_000;
#[cfg_attr(debug_assertions, allow(dead_code))]
const SIDECAR_RESTART_BACKOFF_MAX_MS: u64 = 8_000;
#[cfg_attr(debug_assertions, allow(dead_code))]
const SIDECAR_RESTART_STABLE_MS: u64 = 60_000;

/// 一次运行期重启的计划：第几次（1 起算）与拉起前要等的退避毫秒。
#[cfg_attr(debug_assertions, allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct SidecarRestartStep {
    attempt: u32,
    backoff_ms: u64,
}

#[cfg_attr(debug_assertions, allow(dead_code))]
fn sidecar_restart_backoff_ms(attempt_index: u32) -> u64 {
    let mut ms = SIDECAR_RESTART_BACKOFF_BASE_MS;
    for _ in 0..attempt_index {
        ms = ms.saturating_mul(2).min(SIDECAR_RESTART_BACKOFF_MAX_MS);
    }
    ms.min(SIDECAR_RESTART_BACKOFF_MAX_MS)
}

/// 已连续尝试 `consecutive` 次之后的下一步；到上限回 `None`（终端态）。
#[cfg_attr(debug_assertions, allow(dead_code))]
fn sidecar_restart_step(consecutive: u32) -> Option<SidecarRestartStep> {
    if consecutive >= SIDECAR_RESTART_ATTEMPTS {
        return None;
    }
    Some(SidecarRestartStep {
        attempt: consecutive + 1,
        backoff_ms: sidecar_restart_backoff_ms(consecutive),
    })
}

#[cfg_attr(debug_assertions, allow(dead_code))]
fn sidecar_restart_total_backoff_ms(attempts: u32) -> u64 {
    (0..attempts).map(sidecar_restart_backoff_ms).sum()
}

/// 健康存活超过该窗口才清零失败计数（纯函数，供单测钉住「不无限重拉」的判据）。
#[cfg_attr(debug_assertions, allow(dead_code))]
fn sidecar_restart_failures_after_healthy(failures: u32, healthy_ms: u64) -> u32 {
    if healthy_ms >= SIDECAR_RESTART_STABLE_MS {
        0
    } else {
        failures
    }
}

/// 自动重启时的启动页可见读数（`run/launch-status.json` 的 message）。
#[cfg_attr(debug_assertions, allow(dead_code))]
fn sidecar_restart_status_text(attempt: u32, total: u32, backoff_ms: u64) -> String {
    format!(
        "内嵌服务已退出，正在第 {attempt}/{total} 次自动重启（等待 {:.1} 秒）…",
        backoff_ms as f64 / 1000.0
    )
}

/// 重试耗尽后的终端态原因：写进 `run/app-service-exit.json` 的 `reason`，同时随事件
/// 推给主窗。措辞只陈述已发生的事实，并点名排障入口。
#[cfg_attr(debug_assertions, allow(dead_code))]
fn sidecar_terminal_reason(code: Option<i32>, attempts: u32, total_backoff_ms: u64) -> String {
    let code_part = match code {
        Some(c) => format!("退出码 {c}"),
        None => "未拿到退出码".to_string(),
    };
    format!(
        "内嵌服务（standalone server）在运行期退出（{code_part}），已自动重启 {attempts} 次\
         （累计退避 {} 秒）仍无法恢复：服务已断，已停止自动重启。原因见 run/app-service-exit.json \
         与 log/current/shell/shell.log（上方 [sidecar] 日志）",
        total_backoff_ms / 1000
    )
}

/// 生产模式：以 Node sidecar 启动 Next standalone server，端口就绪后主窗口跳转。
///
/// 进程经 **tauri-plugin-shell** 拉起（而不是 `std::process::Command`）：
/// 官方插件按平台选解释器并让 `kill()` 连带回收子进程，跨平台回收因此不必
/// 自己写两套（见 SIDECAR 静态量的注释）。
/// sidecar 的两个运行目标（**相对载荷根**，斜杠形式）。
///
/// 为什么不是绝对路径：Windows 上 `current_exe()` 给的是 `\\?\` verbatim 路径，
/// `resource_dir()` 由它派生；这种字符串交给 node 会被解析坏（实测报
/// `EISDIR ... lstat 'F:'`）。完整推导与现场记在 `resolve_standalone_payload` 里。
///
/// 两条必须与载荷布局一一对应：`scripts/standalone-runtime.mjs` 由
/// `scripts/standalone-private-inputs.mjs` 的 `RUNTIME_SCRIPTS` 带出去、
/// `server.js` 由 Next 的 standalone 输出带出去，二者都在载荷根同一层；
/// `resolve_standalone_payload` 里的 `exists()` 判据用的就是这个相对形态的绝对化结果。
///
/// 判据由 `standalone_payload_tests` 按**源码文本**核对（不在用例里引用这两个常量：
/// 那样 debug 构建会因为 `cfg` 掉它们而编不过，`cargo test` 不带 `--release` 就红了）。
/* release-only 使用者（`resolve_standalone_payload` 在 `#[cfg(not(debug_assertions))]` 里）：
 * debug 档 clippy 看不见它们，按档位豁免；release 构建照常判未使用。 */
#[cfg_attr(debug_assertions, allow(dead_code))]
const SIDE_REL_RUNTIME_ENTRY: &str = "scripts/standalone-runtime.mjs";
#[cfg_attr(debug_assertions, allow(dead_code))]
const SIDE_REL_SERVER: &str = "server.js";

/// standalone 载荷在资源目录里的落位（`spawn_sidecar` 需要的三件事）。
#[cfg(not(debug_assertions))]
struct StandalonePayload {
    /// Node sidecar 二进制本体（资源根下的 `node[.exe]`）。
    node: std::path::PathBuf,
    /// 载荷根 = `resource_dir()/static`：`server.js` 与 `scripts/` 都在这一层，
    /// 也是子进程的 `cwd`（应用里的运行期目录全按 cwd 解析）。
    app_root: std::path::PathBuf,
    /// 交给 sidecar 的参数：相对载荷根的形态。
    target_arg: &'static str,
}

/// 载荷解析的结果：要么拿到可起的载荷，要么**已经**回退到 dev URL（调用方直接返回）。
#[cfg(not(debug_assertions))]
enum ResolvedPayload {
    Ready(StandalonePayload),
    /// 「没载荷但允许退回 dev server」这条分支已在函数内把应用地址设好，不再起 sidecar。
    FellBackToDevUrl,
}

/// 解析 standalone 载荷的落位，并处理「载荷不全」这条失败路径。
///
/// 抽出来是因为它回答的是另一个问题（**该不该起、起什么**），而 `spawn_sidecar` 回答的是
/// 「怎么起、输出谁读、退出怎么收」（§12.13：按职责切，而不是在长函数里加注释分段）。
#[cfg(not(debug_assertions))]
fn resolve_standalone_payload(
    app: &tauri::AppHandle,
) -> Result<ResolvedPayload, Box<dyn std::error::Error>> {
    let res_dir = app.path().resource_dir()?;
    // 载荷落位只认打包配置这一份形态（实测生成的 installer.nsi 里的 File 指令）：
    //   · `bundle.resources = ["static/"]` → `resource_dir()/static/**`，`server.js` 在那
    //     一层；目录前缀被保留，不会被摊平到资源根。
    //   · `bundle.externalBin = ["binaries/node"]` → `resource_dir()/node.exe`：打包器
    //     剥掉目标三元组后缀，也**不留 `binaries/` 子目录**。旧代码拼的
    //     `resource_dir()/binaries/node.exe` 在真安装目录里从来不存在（`/oname=node.exe`
    //     就是证据），这是 standalone 形态一直没接通的第二个原因——第一个是那时候根本
    //     没有装配者（`resources` 段是空的）。
    let app_root = res_dir.join("static");
    let node = res_dir.join(sidecar_binary_name());
    // `Path::join` 在 Windows 上吃正斜杠，所以 exists() 判据与传给 sidecar 的参数
    // 用**同一个**相对形态拼出来，不可能各写一份后漂开。
    let server = app_root.join(SIDE_REL_SERVER);
    let missing = format!(
    "standalone 载荷缺失：{:?}。两段装配都要在——beforeBuildCommand（scripts/build-desktop.mjs）\
     组装 src-tauri/static，tauri.conf.json 的 bundle.resources 把它装进资源目录",
    server
  );
    if server.exists() {
        // 运行目标按**内容**选：新载荷里有 `scripts/standalone-runtime.mjs` 就走它（由它装配
        // 运行期 env——分发产物里没有 `.env`，见规范 §7.6；后续它还负责在
        // `COMFY_EXECUTOR=host` 时拉起执行宿主），没有就退回直接起 `server.js`，兼容按旧
        // 配置组装出来的载荷。判据是「文件在不在」，与 §1.5「按检出里有没有编排器」同取向。
        //
        // 交给它的参数必须是**相对载荷根**的形态，不能是绝对路径：Windows 上
        // `std::env::current_exe()` 返回 `\\?\` 开头的 verbatim 路径，`resource_dir()` 由它
        // 派生——Rust 自己处理这种路径完全正常（上面的 `exists()` 就判得对），但把这份字符串
        // 当**参数**交给 node，node 会在 `\\?\F:` 处断开并报 `EISDIR: illegal operation on a
        // directory, lstat 'F:'`。现场与根因完全连不上，而且这条只在真桌包形态下才走到
        // （开发检出永远走 prebuilt 分支，所以它潜伏到本次实测才露头）。
        let target_arg = if app_root.join(SIDE_REL_RUNTIME_ENTRY).exists() {
            SIDE_REL_RUNTIME_ENTRY
        } else {
            SIDE_REL_SERVER
        };
        return Ok(ResolvedPayload::Ready(StandalonePayload {
            node,
            app_root,
            target_arg,
        }));
    }
    // 允许回退 dev 的模式判据：只认「显式 standalone」这一种拒绝回退的情形，所以判的是
    // **缺省值**而不是整条字符串比较；启动模式的唯一读取点仍在 `setup_standalone_runtime`。
    let refuses_dev_fallback = matches!(
        std::env::var("COMFYAPP_LAUNCH_MODE").as_deref(),
        Ok("standalone")
    );
    if refuses_dev_fallback {
        // 显式 standalone 但资源缺失：必须报错，禁止悄悄回退 dev——否则「装的是独立版却
        // 跑成 dev」会产生歧义行为。
        return Err(missing.into());
    }
    // 默认/未显式指定：回退到 dev URL（launcher 的 prebuilt 分支会自己起 dev server），
    // 避免「直接 cargo build --release（没跑 beforeBuildCommand）」让壳启动即 panic。
    if let Ok(dev_url) = std::env::var("COMFYAPP_DEV_URL") {
        log::warn!(
            "[ComfyAPP] standalone server.js 缺失，回退到 dev URL: {}",
            dev_url
        );
        if let Some(state) = app.try_state::<AppState>() {
            state.set_app_url(dev_url);
        }
        return Ok(ResolvedPayload::FellBackToDevUrl);
    }
    Err(missing.into())
}

/// 生产模式：起内嵌 standalone server（sidecar）。
///
/// `project_root_for_exit` 只服务一件事：sidecar **终止**时用它落「应用服务为什么
/// 结束」的记录（ISSUE #1692），落点在 `run/app-service-exit.json`。为什么记这一笔
/// 要由壳来写——这一档用户看到的是「窗口还在、页面全连不上」，而探测那一格打的是
/// 服务自己的 HTTP，服务不在就永远问不到原因；壳持有句柄，是此刻唯一活着的旁证人。
/// standalone 下项目根可能是空串（安装目录里没有检出）：那种情况写侧静默返回
/// false，界面退回「没有原因可讲」，不影响启动也不影响回收。
#[cfg(not(debug_assertions))]
fn spawn_sidecar(
    app: &tauri::AppHandle,
    project_root_for_exit: &str,
) -> Result<(), Box<dyn std::error::Error>> {
    let payload = match resolve_standalone_payload(app)? {
        ResolvedPayload::FellBackToDevUrl => return Ok(()),
        ResolvedPayload::Ready(p) => p,
    };
    /* 防御性守卫（ISSUE #3857）：SIDECAR 槽位已有句柄时再 spawn 会把旧 child
     * 覆盖成孤儿（kill_sidecar 只收得到最后一个）。现行唯一调用点在 setup 阶段
     * 执行一次；真重复到这里说明别处出了错，拒绝覆盖而不是静默顶掉。 */
    {
        let slot = SIDECAR
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if slot.is_some() {
            return Err("sidecar 已在运行，拒绝重复拉起".into());
        }
    }

    // 端口交接的 TOCTOU（ISSUE #4347）：pick_free_port 拿到端口即放手，到 node
    // 真正 bind 之间可能被其它进程抢占——sidecar 因 EADDRINUSE 一类原因早夭，
    // 一次启动就此失败。这里按「拉起后 grace 窗口内就退」判失败，换一个新端口
    // 重试；重试救的是「可避免的失败」，三次都早退时维持单次失败的原有行为
    // （Terminated 已记录，启动页按不可达处理，不挂死）。
    for attempt in 1..=SIDECAR_PORT_ATTEMPTS {
        SIDECAR_TERMINATED.store(false, Ordering::Relaxed);
        let port = pick_free_port();
        spawn_sidecar_attempt(app, &payload, port, project_root_for_exit)?;

        // grace 窗口：还活着 = 端口到手；窗口内就退 = 换端口重试。等待写在
        // 启动页可见的状态里（ISSUE #4391）：setup 在主线程，grace 期间启动页的
        // 轮询 IPC 会停摆，至少让用户看到「在等什么」。
        if !sidecar_died_within(SIDECAR_START_GRACE) {
            // 更新应用 URL，供启动页 ready 后导航（入口停在根路径，#4957）
            let app_url = format!("http://127.0.0.1:{}/", port);
            if let Some(state) = app.try_state::<AppState>() {
                state.set_app_url(app_url);
            }
            // 启动成功只是第一步：挂上运行期监督线程，之后它再退出就按退避重拉。
            arm_sidecar_supervisor(
                app.clone(),
                payload,
                port,
                project_root_for_exit.to_string(),
            );
            return Ok(());
        }
        shell_launch::write_idle_status(
            project_root_for_exit,
            "shell-prepare",
            &format!(
        "内嵌服务第 {attempt}/{SIDECAR_PORT_ATTEMPTS} 次拉起未成功（端口 {port} 可能被抢占），\
         正在换端口重试…"
      ),
            None,
        );
        log::warn!(
            "[ComfyAPP] sidecar 第 {attempt}/{SIDECAR_PORT_ATTEMPTS} 次拉起后立即退出\
       （端口 {port} 可能已被抢占，或载荷自身起不来），换新端口重试"
        );
    }
    log::error!(
        "[ComfyAPP] sidecar 连续 {SIDECAR_PORT_ATTEMPTS} 次拉起后立即退出：进入可见失败态\
     （启动页面板给出原因与排障入口），原因见 run/app-service-exit.json 与上方 [sidecar] 日志"
    );
    shell_launch::mark_launch_failed(
        project_root_for_exit,
        &format!(
            "内嵌服务（standalone server）连续 {SIDECAR_PORT_ATTEMPTS} 次拉起后立即退出，未能启动。\n\
             服务已不可用：原因见 run/app-service-exit.json 与 log/current/shell/shell.log\
             （上方 [sidecar] 日志）。"
        ),
    );

    // 注意：不再在此直接导航「应用」窗口。启动页（splash）会自行探测 sidecar 端口，
    // 就绪后调用 navigate_to_app 命令把隐藏的 main 窗口导航到应用 URL；main 页面真正
    // 加载完成（on_page_load Finished）时再由 setup 中注册的回调交换窗口。这样由启动页
    // 统一编排，避免与启动页的探测重复导航导致应用被加载两次。

    Ok(())
}

/// 单次 sidecar 拉起：组命令 → spawn → 槽位 / Job 兜底 → 输出泵。`spawn` 失败
/// （node 缺失一类）原样上抛；成功返回后由调用方观察 grace 窗口判断端口是否
/// 到手（ISSUE #4347 的重试编排在外层 [`spawn_sidecar`]）。
#[cfg(not(debug_assertions))]
fn spawn_sidecar_attempt(
    app: &tauri::AppHandle,
    payload: &StandalonePayload,
    port: u16,
    project_root_for_exit: &str,
) -> Result<(), Box<dyn std::error::Error>> {
    use tauri_plugin_shell::process::CommandEvent;
    use tauri_plugin_shell::ShellExt;

    // 参数用**相对载荷根**的形态（根因见 `resolve_standalone_payload` 里那段 verbatim
    // 路径的实测说明），`cwd` 给到载荷根，二者指向同一个文件。
    //
    // 直接执行 sidecar 二进制本身（不经 shell 解释器）：`Command::new` 在 shell 插件里是
    // 「可执行 + 参数」语义，路径由资源目录给出，不需要 `sh -c` / `cmd /C` 这层间接 ——
    // 少一层中转就少一个孤儿来源。
    let (mut rx, child) = app
        .shell()
        .command(payload.node.to_string_lossy().to_string())
        .args([payload.target_arg])
        .env("PORT", port.to_string())
        .env("HOSTNAME", "127.0.0.1")
        // cwd = 载荷根（`server.js` 所在那一层），不是资源根：应用里的运行期目录
        // （`log/` / `data/` / `public/generated/` / `db.sqlite`）全部按 `process.cwd()`
        // 解析，而 Next 的 standalone server 启动即 `process.chdir(__dirname)`——两者必须
        // 落在同一层，否则「server 写的库」和「入口要补的配置」是两个地方。
        .current_dir(&payload.app_root)
        .spawn()?;
    let sidecar_pid = child.pid();
    *SIDECAR
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(child);
    // OS 级兜底（ISSUE #4165）：给 sidecar 这棵树也挂 KILL_ON_JOB_CLOSE job。
    // 正常关窗走 kill_sidecar（插件 kill + reap 补刀）；壳被硬杀时那条链一步都
    // 跑不了，由 OS 关闭壳持有的 job 句柄当场终止整棵树——与编排器那棵树
    // （attach_kill_on_close_job）同构。standalone 不写会话锚点，下一次启动的
    // 孤儿回收对它没有认亲方式，所以这一层必须在壳死当场生效。
    shell_launch::attach_sidecar_kill_on_close_job(sidecar_pid);

    // sidecar 的 stdout/stderr 必须有人读：shell 插件把输出投递到事件通道，
    // 无人消费时管道写满会让 sidecar 静默卡死（表现为「服务一直不就绪」）。
    // 落进壳日志，也正好补上 standalone 脱离 launcher 时的诊断通道。
    // 事件循环里还要写「应用服务结束原因」，因此再取一份 project_root（外层那个
    // 后面还要用）；move 闭包按值捕获，与 tauri 的 'static 要求一致。
    let exit_root = project_root_for_exit.to_string();
    let generation = SIDECAR_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn(async move {
        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stdout(line) => {
                    log::info!("[sidecar] {}", String::from_utf8_lossy(&line).trim_end())
                }
                CommandEvent::Stderr(line) => {
                    log::warn!("[sidecar] {}", String::from_utf8_lossy(&line).trim_end())
                }
                CommandEvent::Terminated(payload) => {
                    log::info!("[sidecar] terminated: {:?}", payload.code);
                    /* 壳亲眼看到它死了：把这一事实记给第二档探活判据（ISSUE #4151），此后
                     * get_app_service_liveness 不再靠 PID 探测作答。写在事件回调里而不是
                     * 别处：这个事件是壳内唯一「确定它已退出」的时刻。句柄留在槽位里——
                     * 退出时 kill_sidecar 还要靠它回收作业内可能残留的孙辈进程。 */
                    SIDECAR_TERMINATED.store(true, Ordering::Relaxed);
                    /* 服务死的那一刻落盘（ISSUE #1692 的 sidecar 档）：探测那一格打的是服务
                     * 自己的 HTTP，服务一不在就永远问不到「为什么没了」——答案只能由此刻
                     * 还活着的壳写下（见 shell_launch::write_sidecar_exit_record）。写在事件回调里
                     * 而不是别处：这个事件是唯一带着退出码的地方。落盘是同步文件 IO，
                     * 挪进阻塞线程池（ISSUE #4393）——泵本身在 tokio worker 上，别让
                     * 一次性小文件写占住 async 上下文。 */
                    let exit_root = exit_root.clone();
                    let code = payload.code;
                    let reason = shell_launch::sidecar_exit_reason(payload.code);
                    tauri::async_runtime::spawn_blocking(move || {
                        shell_launch::write_sidecar_exit_record(&exit_root, code, &reason);
                    });
                    /* 运行期监督线程在等这一声（启动期它还没挂上，发送方为空）：
                     * 退出码随通知带过去，终端态记录要用它说清「这一次是什么结束的」。 */
                    if let Ok(sender) = SIDECAR_EXIT_TX.lock() {
                        if let Some(tx) = sender.as_ref() {
                            let _ = tx.send((generation, code));
                        }
                    }
                }
                _ => {}
            }
        }
    });
    Ok(())
}

/// 一次运行期重启编排的结局。
#[cfg(not(debug_assertions))]
enum SidecarRestartOutcome {
    Recovered { port: u16 },
    GiveUp,
    Shutdown,
}

/// 挂上运行期监督：首次启动成功后调用一次（`spawn_sidecar` 是唯一的调用方）。
#[cfg(not(debug_assertions))]
fn arm_sidecar_supervisor(
    app: tauri::AppHandle,
    payload: StandalonePayload,
    port: u16,
    project_root: String,
) {
    let (tx, rx) = std::sync::mpsc::channel::<SidecarExitSignal>();
    *SIDECAR_EXIT_TX
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(tx);
    let spawned = std::thread::Builder::new()
        .name("comfyapp-sidecar-supervisor".to_string())
        .spawn(move || supervise_sidecar(app, payload, port, project_root, rx));
    if let Err(e) = spawned {
        log::warn!(
            "[ComfyAPP] 无法启动 sidecar 监督线程（{e}）：运行期崩溃不会自动重启，\
             但仍按原样落盘结束记录"
        );
    }
}

/// 运行期监督主循环：等一次退出 → 按退避重拉 → 恢复后导航主窗；耗尽则进入终端态。
#[cfg(not(debug_assertions))]
fn supervise_sidecar(
    app: tauri::AppHandle,
    payload: StandalonePayload,
    initial_port: u16,
    project_root: String,
    rx: SidecarExitReceiver,
) {
    let mut port = initial_port;
    let mut current_gen = SIDECAR_GENERATION.load(Ordering::SeqCst);
    let mut failures: u32 = 0;
    let mut last_healthy_at: Option<std::time::Instant> = Some(std::time::Instant::now());
    let mut pending: Option<Option<i32>> = if SIDECAR_TERMINATED.load(Ordering::Relaxed) {
        Some(None)
    } else {
        None
    };
    loop {
        let Some(code) = next_sidecar_exit(&rx, current_gen, &mut pending) else {
            return;
        };
        if SIDECAR_SHUTTING_DOWN.load(Ordering::Relaxed) {
            return;
        }
        if let Some(at) = last_healthy_at.take() {
            failures =
                sidecar_restart_failures_after_healthy(failures, at.elapsed().as_millis() as u64);
        }
        log::error!(
            "[ComfyAPP] sidecar 运行期退出（{:?}，端口 {}）：进入自动重启编排（连续失败 {} 次，最多 {} 次，指数退避）",
            code,
            port,
            failures,
            SIDECAR_RESTART_ATTEMPTS
        );
        match restart_sidecar_after_exit(&app, &payload, &project_root, &rx, &mut failures, code) {
            SidecarRestartOutcome::Recovered { port: next_port } => {
                port = next_port;
                current_gen = SIDECAR_GENERATION.load(Ordering::SeqCst);
                let app_url = format!("http://127.0.0.1:{port}/");
                if let Some(state) = app.try_state::<AppState>() {
                    state.set_app_url(app_url.clone());
                }
                log::info!(
                    "[ComfyAPP] sidecar 自动重启成功（端口 {}），主窗将导航到新地址",
                    port
                );
                last_healthy_at = Some(std::time::Instant::now());
                navigate_to_restarted_sidecar(&app, &app_url);
                drain_sidecar_notifications(&rx);
                if SIDECAR_TERMINATED.load(Ordering::Relaxed) {
                    pending = Some(None);
                }
            }
            SidecarRestartOutcome::GiveUp => return,
            SidecarRestartOutcome::Shutdown => return,
        }
    }
}

/// 等当前代次的一次退出通知（旧代次迟到的通知忽略）；通道断开回 `None`。
#[cfg(not(debug_assertions))]
fn next_sidecar_exit(
    rx: &SidecarExitReceiver,
    current_gen: u32,
    pending: &mut Option<Option<i32>>,
) -> Option<Option<i32>> {
    if let Some(code) = pending.take() {
        return Some(code);
    }
    loop {
        match rx.recv() {
            Ok((generation, code)) if generation == current_gen => return Some(code),
            Ok(_) => continue,
            Err(_) => return None,
        }
    }
}

/// 崩溃后的一次完整重拉：按指数退避逐次拉起（每次换空闲端口，避开旧树仍占着的
/// 端口），直到一次尝试挺过 grace。耗尽由 `sidecar_restart_step` 判，调用方进终端态。
#[cfg(not(debug_assertions))]
fn restart_sidecar_after_exit(
    app: &tauri::AppHandle,
    payload: &StandalonePayload,
    project_root: &str,
    rx: &SidecarExitReceiver,
    failures: &mut u32,
    code: Option<i32>,
) -> SidecarRestartOutcome {
    loop {
        if SIDECAR_SHUTTING_DOWN.load(Ordering::Relaxed) {
            return SidecarRestartOutcome::Shutdown;
        }
        let Some(step) = sidecar_restart_step(*failures) else {
            let total = sidecar_restart_total_backoff_ms(*failures);
            report_sidecar_restart_exhausted(app, project_root, code, *failures, total);
            return SidecarRestartOutcome::GiveUp;
        };
        let status =
            sidecar_restart_status_text(step.attempt, SIDECAR_RESTART_ATTEMPTS, step.backoff_ms);
        shell_launch::write_idle_status(project_root, "shell-prepare", &status, None);
        log::warn!(
            "[ComfyAPP] sidecar 自动重启第 {}/{} 次：等待 {}ms 后拉起",
            step.attempt,
            SIDECAR_RESTART_ATTEMPTS,
            step.backoff_ms
        );
        if !sidecar_wait_unless_shutdown(Duration::from_millis(step.backoff_ms)) {
            return SidecarRestartOutcome::Shutdown;
        }
        release_dead_sidecar(project_root);
        *failures += 1;
        SIDECAR_TERMINATED.store(false, Ordering::Relaxed);
        drain_sidecar_notifications(rx);
        let port = pick_free_port();
        match spawn_sidecar_attempt(app, payload, port, project_root) {
            Ok(()) => {
                if sidecar_died_within(SIDECAR_START_GRACE) {
                    log::warn!(
                        "[ComfyAPP] sidecar 第 {}/{} 次自动重启拉起后立即退出（端口 {}），继续退避",
                        step.attempt,
                        SIDECAR_RESTART_ATTEMPTS,
                        port
                    );
                    drain_sidecar_notifications(rx);
                    continue;
                }
                return SidecarRestartOutcome::Recovered { port };
            }
            Err(e) => {
                log::warn!(
                    "[ComfyAPP] sidecar 第 {}/{} 次自动重启拉起失败：{e}",
                    step.attempt,
                    SIDECAR_RESTART_ATTEMPTS
                );
                drain_sidecar_notifications(rx);
            }
        }
    }
}

/// 退避等待，但每 50ms 看一次退出标记：关窗时不必等满一个退避周期。
#[cfg(not(debug_assertions))]
fn sidecar_wait_unless_shutdown(total: Duration) -> bool {
    let end = std::time::Instant::now() + total;
    loop {
        if SIDECAR_SHUTTING_DOWN.load(Ordering::Relaxed) {
            return false;
        }
        if std::time::Instant::now() >= end {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[cfg(not(debug_assertions))]
fn drain_sidecar_notifications(rx: &SidecarExitReceiver) {
    while rx.try_recv().is_ok() {}
}

/// 把死掉的那一代从槽位摘掉，并收掉它留在旧 job 里的子孙进程：新实例换端口，
/// 但旧树（next-server / 执行宿主）若还活着会继续占内存与日志句柄。
#[cfg(not(debug_assertions))]
fn release_dead_sidecar(project_root: &str) {
    let dead = SIDECAR
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .take();
    if let Some(child) = dead {
        let pid = child.pid();
        shell_launch::terminate_sidecar_job();
        reap_process_tree(
            project_root,
            pid,
            std::time::Instant::now() + Duration::from_secs(10),
        );
    }
}

/// 重拉成功后把主窗带回应用：交接后已显示的窗口走现成的重导航循环；仍在启动页
/// （主窗隐藏）走启动页不可用同款的「等就绪再导航并交接」。
#[cfg(not(debug_assertions))]
fn navigate_to_restarted_sidecar(app: &tauri::AppHandle, url: &str) {
    let main_visible = app
        .get_webview_window("main")
        .map(|win| win.is_visible().unwrap_or(false))
        .unwrap_or(false);
    if main_visible {
        match url.parse::<tauri::Url>() {
            Ok(parsed) => spawn_renavigate(app.clone(), parsed, false),
            Err(e) => log::warn!("[ComfyAPP] 重拉后的应用地址非法 {url}：{e}"),
        }
    } else {
        navigate_when_ready(app.clone(), url.to_string());
    }
}

/// 重试耗尽的终端态：结束记录落盘（界面读它拿原因）+ 启动页失败态 + 主窗事件。
#[cfg(not(debug_assertions))]
fn report_sidecar_restart_exhausted(
    app: &tauri::AppHandle,
    project_root: &str,
    code: Option<i32>,
    attempts: u32,
    total_backoff_ms: u64,
) {
    let reason = sidecar_terminal_reason(code, attempts, total_backoff_ms);
    log::error!("[ComfyAPP] {reason}");
    shell_launch::write_sidecar_exit_record(project_root, code, &reason);
    shell_launch::mark_launch_failed(project_root, &reason);
    let payload = serde_json::json!({
        "attempts": attempts,
        "lastExitCode": code,
        "totalBackoffMs": total_backoff_ms,
        "reason": reason,
        "exitRecord": "run/app-service-exit.json",
        "shellLog": "log/current/shell/shell.log",
    });
    if let Err(e) = app.emit(SIDECAR_RESTART_EXHAUSTED_EVENT, payload) {
        log::warn!("[ComfyAPP] 推送自动重启耗尽事件失败：{e:?}");
    }
}

/// 启动页兜底：老版本 app.exe 编译时 src-tauri/static 里还没有 splash.html，
/// 窗口加载 tauri://localhost/splash.html 会 404 —— 画面只剩窗口底色（纯黑），
/// 且页面里的 JS 根本不执行，永远不会自动跳转到 dev server，表现为「窗口黑屏」。
/// 检测到资源缺失时改为轮询应用地址，就绪后直接导航，保证用户最终能看到界面。
#[cfg(not(debug_assertions))]
fn navigate_when_ready(handle: tauri::AppHandle, url: String) {
    let parsed = match url.parse::<tauri::Url>() {
        Ok(u) => u,
        Err(e) => {
            log::warn!("[ComfyAPP] 应用地址非法 {}：{}", url, e);
            return;
        }
    };
    if let Err(e) = register_remote_capability(&handle, &url) {
        log::warn!("[ComfyAPP] 兜底导航前注册远程 capability 失败（{url}）：{e}");
    }
    let host = parsed.host_str().unwrap_or("127.0.0.1").to_string();
    let port = parsed.port_or_known_default().unwrap_or(80);
    // 启动页不可用，没有可保留的进度画面 —— 主窗会提前显示，因此占位就是这段时间
    // 唯一的界面（见 watch_main_first_paint）。
    watch_main_first_paint(handle.clone(), true);

    std::thread::spawn(move || {
        // 500ms × 240 ≈ 120s 预算 —— #2192 起统一走 poll_clock（每拍先 tick 再探测）。
        let mut clock =
            poll_clock::PollClock::new(Duration::from_secs(120), Duration::from_millis(500));
        while !clock.expired() {
            clock.tick();
            if tcp_probe(host.as_str(), port) {
                // 端口刚通时 HTTP 未必已能响应，稍等一下再导航 —— 这是就绪后的
                // **沉降等待**，不是轮询拍（拍只有一种，在循环顶上）。
                std::thread::sleep(Duration::from_millis(500));
                if let Some(win) = handle.get_webview_window("main") {
                    if let Ok(target) = url.parse::<tauri::Url>() {
                        // 兜底导航失败原先被吞：主窗停在黑屏/旧页且无读数（ISSUE #4348）。
                        if let Err(e) = win.navigate(target) {
                            log::warn!("[ComfyAPP] 兜底导航到应用地址失败（{url}）：{e:?}");
                        }
                    }
                }
                // 启动页（splash）不可用，无窗口可交换：直接显示「应用」窗口并关闭黑屏 splash。
                // 用户已放弃本次启动时止步——壳正在退出，别把主窗又显示出来。
                let abandoned = handle
                    .try_state::<AppState>()
                    .map(|s| s.is_abandoned())
                    .unwrap_or(false);
                if !abandoned {
                    show_main_window_without_focus(&handle, false);
                    close_splash_window(&handle);
                }
                return;
            }
        }
        log::warn!("[ComfyAPP] 等待应用地址就绪超时：{}", url);
    });
}

/// 启动页不可用时的**唯一兜底**：等应用地址就绪后直接导航并显示主窗。
///
/// 两个调用点共用它，判据只在这里写一遍：
///   · `setup_standalone_runtime`：`splash.html` 资源没嵌入（老壳 / 构造异常）；
///   · `spawn_splash_watchdog`：资源在、**启动页的 WebView 却没起来**——现场是
///     WebView2 建窗报 `HRESULT(0x80070057) 参数错误`，窗口对象存在但
///     `url()` 永远拿不到 `splash.html`，页面 JS 从不执行，于是没人会调
///     `navigate_to_app`，主窗一直停在 `about:blank`（隐藏态没有任务栏图标，
///     从托盘唤起看到的就是白屏）。
///
/// 原先的判据是「资源有没有嵌进二进制」（`has_splash`），它看不见第二种形态，
/// 于是这一类故障没有出口。这里把它接上：**启动页跑不起来**与**启动页不存在**
/// 对用户是同一件事，走同一条路。
/* release-only 使用者：`setup_standalone_runtime` / 主窗看护都在
 * `#[cfg(not(debug_assertions))]` 里；debug 档 clippy 看不见它们。 */
#[cfg_attr(debug_assertions, allow(dead_code))]
fn fallback_without_splash(handle: &tauri::AppHandle) {
    #[cfg(not(debug_assertions))]
    {
        let Some(state) = handle.try_state::<AppState>() else {
            return;
        };
        let url = state.app_url();
        if url.is_empty() {
            /* 应用地址还没定：没有可导航的目标。正常路径下 `LaunchContext::collect()`
             * 早已把它写进 AppState（prebuilt 的 `COMFYAPP_DEV_URL` / standalone 的
             * sidecar 端口），这里落空只说明这次启动连地址都没解析出来。 */
            log::warn!("[ComfyAPP] 启动页不可用，但应用地址尚未确定，无法回退导航");
            return;
        }
        log::warn!(
            "[ComfyAPP] 启动页不可用（资源缺失或 WebView 未生效），就绪后直接导航到 {}",
            url
        );
        navigate_when_ready(handle.clone(), url);
    }
    #[cfg(debug_assertions)]
    {
        /* debug 构建（`pnpm tauri dev`）没有这条兜底：`navigate_when_ready` 只在
         * release 编译，且那时启动页由 dev server 提供，不依赖内嵌资源。 */
        let _ = handle;
        log::warn!("[ComfyAPP] 启动页不可用（debug 构建没有「等就绪直接导航」这条兜底）");
    }
}

/// 主窗首帧看护：在应用自己渲染出界面之前，**不让 WebView2 的空白首帧露出来**。
///
/// 现场（ISSUE #730）：启动页探测到应用端口可响应后调 `navigate_to_app`，而
/// 「TCP 可连」与「首帧能画出来」之间还有一段实打实的等待——dev 模式下要等
/// next dev 编译路由（冷启动十几秒）。这段等待里的画面在一分钟内会先后呈现
/// 三种样子，看起来都像「坏了」：
///
/// 1. **WebView2 自带的「无法访问此页面 / ERR_CONNECTION_REFUSED」**：端口可连
///    但 HTTP 还没开始服务，或者请求在首编译期间被拒（与 §5 对照表里那条同族，
///    区别是它在**交接之后**发生）；
/// 2. **纯白空白**：Next 的 document 壳已下发，而骨架里的内容还在等 RSC 首帧；
/// 3. **主窗（无原生装饰）自身**：标题行由前端接管，页面没画出来时，
///    右上角的关闭按钮自然也不存在——用户看到的就是「没有关闭按钮的窗口」。
///
/// 因此把「等首帧」这段从主窗里挪走：探测期间每次 tick 往主窗注入一次加载占位
/// （`MAIN_LOADING_STUB_JS`），启动页（带进度、日志面板与关闭按钮）保持可见；
/// 一旦读到「应用已经自己渲染出文档」就立刻收手，交接仍由
/// `on_main_page_finished` 完成——那里还有 TCP 可达性二次校验，不可达就继续
/// 重导航并保持启动页，全程不会把错误页当应用显示。
///
/// `stub_visible` 由调用方按启动模式给：dev / prebuilt 恒为 true（此时应用首帧
/// 必然晚于导航），standalone 是 false（内嵌 server 随壳一起就绪，主窗很快有画面，
/// 贴占位反而白闪一下）。**看护本身两种形态都要跑**——它同时是「首帧到位」这件事
/// 在日志里唯一的界标，占位贴不贴才是由 `stub_visible` 分叉的那一步。
///
/// 判据是 **URL 离开 about:blank** 而不是「主窗可见」：主窗在 setup 时就已创建，
/// `is_visible()` 在交接前后都是 false，拿它当界标会让探测提前退出。
fn watch_main_first_paint(handle: tauri::AppHandle, mut stub_visible: bool) {
    if handle.get_webview_window("main").is_none() {
        return;
    }
    std::thread::spawn(move || {
        // 预算 120s 不变（原 250ms × 480）；退避：前 40 拍（10s）每 250ms ——
        // 首帧大多落在前几秒，别让用户多等 —— 之后 500ms（#2192 统一走 poll_clock）。
        let mut clock = poll_clock::PollClock::with_backoff(
            Duration::from_secs(120),
            Duration::from_millis(PROBE_INTERVAL_MS),
            40,
            Duration::from_millis(500),
        );
        while !clock.expired() {
            // 每拍先睡：这一条是首绘看护那次事故的结构性解法 —— 原来睡在循环底、
            // 「URL 还不是应用地址」那一支 `continue` 会跳过它，480 次探测在微秒内
            // 烧完（守着这件事的测试在 tests 段：first_paint_watch_never_spins_without_sleeping）。
            clock.tick();
            let Some(win) = handle.get_webview_window("main") else {
                return;
            };
            if handle
                .try_state::<AppState>()
                .map(|s| s.is_abandoned())
                .unwrap_or(false)
            {
                return;
            }
            if handle
                .try_state::<AppState>()
                .map(|s| s.is_main_shown())
                .unwrap_or(false)
            {
                log::info!("[ComfyAPP] main window shown, first paint watch stops");
                return;
            }
            let url = win.url().map(|u| u.to_string()).unwrap_or_default();
            if !is_app_url(&url) {
                // 这一支无需自睡：拍首的 `tick()` 在任何 `continue` 之前（#2192 之前的
                // 事故现场：sleep 在循环底，这一支把它跳过，看护提前下班、占位再没机会贴上）。
                continue;
            }
            if app_document_shown(&handle) {
                log::info!(
                    "[ComfyAPP] main first paint observed, watch stops (url={})",
                    url
                );
                return;
            }
            // 占位只注入一次：eval 是**就位即执行**的，注入之后这次导航就算被错误页
            // 顶掉也无所谓——页面里开着的重试定时器会把占位重新贴回来（见
            // MAIN_LOADING_STUB_JS 里 setInterval 的注释）。
            if stub_visible {
                if let Err(e) = win.eval(MAIN_LOADING_STUB_JS) {
                    log::warn!("[ComfyAPP] main loading stub eval failed: {:?}", e);
                }
                stub_visible = false;
            }
        }
        log::warn!(
            "[ComfyAPP] main first paint watch timed out ({}s), splash kept",
            clock.budget_secs()
        );
    });
}

/// 应用退出时回收 sidecar 整棵进程树。
///
/// 两道机制，缺一不可（AGENTS 硬规则 3：必须杀整棵树）：
///   1. **shell 插件自己的 `kill()`** —— 它按平台选机制（Windows 任务终止 /
///      POSIX 进程组信号），是「跨平台」这件事最不该自己手写的一段；
///   2. **编排侧的统一回收**（scripts/launcher-core/reject.mjs → 见下）——
///      插件保证「跟随平台」，统一回收保证「不漏」：Node 之下的 next-server /
///      turbopack worker 才是真正会残留成孤儿的那几层。
///
/// 此前这里写死 `taskkill /T /F`，在 Linux/macOS 上等于**什么也不做**；改成
/// 只调插件之后仍然只杀到「插件认为的那棵树」。因此把第二道补上，并让**唯一
/// 判据**留在 `scripts/reap-process.mjs`（与编排器、Python 启动器同一入口），
/// 而不是在 Rust 里再写一遍平台分支。
#[cfg(not(debug_assertions))]
fn kill_sidecar(project_root: &str, deadline: std::time::Instant) {
    // 先告诉监督线程「这次退出是壳自己要关」：否则它看见 Terminated 会把正常关窗
    // 当成崩溃、在退出过程中把服务重新拉起来（那会留下孤儿与锁住的日志句柄）。
    SIDECAR_SHUTTING_DOWN.store(true, Ordering::Relaxed);
    let child = SIDECAR
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .take();
    let Some(child) = child else { return };
    // 插件用的 sidecar pid：先记下来，交给统一回收做第二道。
    let pid = child.pid();
    match child.kill() {
        Ok(()) => log::info!("[ComfyAPP] sidecar killed via shell plugin (pid {pid})"),
        Err(e) => log::warn!("[ComfyAPP] sidecar kill via shell plugin failed: {e:?}"),
    }
    reap_process_tree(project_root, pid, deadline);
}

/// 用编排侧的统一回收补一刀（`scripts/reap-process.mjs`）。
///
/// 为什么复用脚本而不是在 Rust 里再写一套：平台判据（Windows `taskkill /T /F`
/// 与 POSIX 进程组）只允许有一份。Rust 侧再写一遍，就是历史上「各写各的、
/// POSIX 上退化成单杀」那条老路的翻版。命令构造与 `shell_launch::spawn_reaper`
/// 共用 `shell_launch::reap_command`（硬规则 3 成文例外，规范 §3.5）。
#[cfg(not(debug_assertions))]
fn reap_process_tree(project_root: &str, pid: u32, deadline: std::time::Instant) {
    if pid == 0 {
        return;
    }
    if project_root.is_empty() {
        // standalone 分发形态（无检出，#4331）：`scripts/reap-process.mjs` 在分发
        // 目录里不存在，统一回收那条路走不通。Windows 有 Job Object 的
        // KILL_ON_JOB_CLOSE 兜底（壳死时 OS 收整棵树）；POSIX 没有等价物——
        // 在这里补树回收，别让 node 之下的 next-server / executor host 残留成
        // 孤儿继续占端口与日志句柄。
        #[cfg(unix)]
        reap_descendants_posix(pid);
        return;
    }
    let Some(command) = shell_launch::reap_command(project_root, pid, &[], "sidecar") else {
        return;
    };
    /* 预算来自退出回收的共享截止时刻（ISSUE #4219），不再各发一个 10s。 */
    let budget = deadline.saturating_duration_since(std::time::Instant::now());
    match shell_launch::run_with_budget(command, budget) {
        Ok(out) => log::info!(
            "[ComfyAPP] sidecar 进程树统一回收：{}",
            String::from_utf8_lossy(&out.stdout).trim()
        ),
        Err(e) => {
            log::warn!("[ComfyAPP] 统一回收未能执行（{e}）；sidecar 可能残留，见 log/nextjs/")
        }
    }
}

/// POSIX（Linux/macOS）standalone 退出树回收（#4331）。
///
/// shell 插件的 `kill()` 只杀 node leader，node 之下的 next-server / 执行宿主
/// 会残留成孤儿；而 standalone 分发目录里没有 `scripts/reap-process.mjs`
/// （统一回收入口），POSIX 也没有 Job Object 兜底——这一刀只能在 Rust 侧补。
///
/// 沿父子关系枚举整棵树：先杀后代、再杀 leader（顺序无关，重要的是都收到
/// SIGKILL）。枚举判据：Linux 走 `/proc/<pid>/status` 的 PPid；macOS 无 /proc，
/// 退用 `pgrep -P` 逐层取直接子进程。深度与数量都有界，防止异常进程关系把
/// 退出路径拖死。
///
/// 可见性挂 `any(test, not(debug_assertions))`：release 由 `reap_process_tree`
/// 的空根分支调用；debug 非测试构建里不存在（避免 dead_code 告警），测试构建
/// 由下方用例直呼。
#[cfg(all(unix, any(test, not(debug_assertions))))]
fn reap_descendants_posix(leader: u32) {
    const MAX_DEPTH: usize = 16;
    const MAX_PIDS: usize = 256;
    let mut tree: Vec<u32> = vec![leader];
    let mut frontier = vec![leader];
    for _ in 0..MAX_DEPTH {
        if frontier.is_empty() || tree.len() >= MAX_PIDS {
            break;
        }
        let mut next = Vec::new();
        for pid in frontier.drain(..) {
            for child in posix_child_pids(pid) {
                if tree.len() >= MAX_PIDS {
                    break;
                }
                if !tree.contains(&child) {
                    tree.push(child);
                    next.push(child);
                }
            }
        }
        frontier = next;
    }
    for pid in tree.iter().rev() {
        // SAFETY：kill(2) 只发信号，无内存安全前提；ESRCH（目标已退出）按已回收处理。
        unsafe {
            libc::kill(*pid as i32, libc::SIGKILL);
        }
    }
    log::info!(
        "[ComfyAPP] standalone POSIX 树回收：SIGKILL {} 个进程（含 leader {leader}）",
        tree.len()
    );
}

/// 某进程的直接子进程（尽力而为：读不到 = 视作没有子进程）。
#[cfg(all(unix, any(test, not(debug_assertions))))]
fn posix_child_pids(pid: u32) -> Vec<u32> {
    #[cfg(target_os = "linux")]
    {
        let mut children = Vec::new();
        if let Ok(entries) = std::fs::read_dir("/proc") {
            for entry in entries.flatten() {
                let Ok(child) = entry.file_name().to_string_lossy().parse::<u32>() else {
                    continue;
                };
                let Ok(status) = std::fs::read_to_string(entry.path().join("status")) else {
                    continue;
                };
                for line in status.lines() {
                    if let Some(rest) = line.strip_prefix("PPid:") {
                        if rest.trim().parse::<u32>() == Ok(pid) {
                            children.push(child);
                        }
                        break;
                    }
                }
            }
        }
        children
    }
    #[cfg(not(target_os = "linux"))]
    {
        match std::process::Command::new("pgrep")
            .arg("-P")
            .arg(pid.to_string())
            .output()
        {
            Ok(out) => String::from_utf8_lossy(&out.stdout)
                .split_whitespace()
                .filter_map(|token| token.parse::<u32>().ok())
                .collect(),
            Err(_) => Vec::new(),
        }
    }
}

#[cfg(all(unix, test))]
mod standalone_posix_reap_tests {
    use super::*;

    /// #4331 的行为判据：standalone（无检出）退出时，POSIX 也要把 sidecar 的
    /// 后代一起收走，而不是只杀 node leader。真起一棵 `sh → sleep` 的小树验证。
    #[test]
    fn posix_tree_reap_kills_descendants_not_just_leader() {
        let marker_path =
            std::env::temp_dir().join(format!("comfyapp-reap-test-{}.txt", std::process::id()));
        let _ = std::fs::remove_file(&marker_path);
        let script = format!("sleep 61 & echo $! > {}; wait", marker_path.display());
        let mut leader = std::process::Command::new("sh")
            .arg("-c")
            .arg(&script)
            .spawn()
            .expect("spawn sh");
        let leader_pid = leader.id();
        // 等 sleep 子进程落地并写下自己的 pid（$! = 最后一个后台任务的 pid）。
        let mut child_pid = 0u32;
        for _ in 0..50 {
            if let Ok(text) = std::fs::read_to_string(&marker_path) {
                if let Ok(pid) = text.trim().parse::<u32>() {
                    child_pid = pid;
                    break;
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        assert!(child_pid > 0, "sleep 子进程没起来（marker 未写出）");

        reap_descendants_posix(leader_pid);
        let _ = leader.wait();

        // leader 与后代都不在了（kill(pid, 0) 报 ESRCH = 返回 -1）。
        std::thread::sleep(std::time::Duration::from_millis(200));
        // SAFETY：kill(2) 只发信号。
        unsafe {
            assert_ne!(libc::kill(leader_pid as i32, 0), 0, "leader 仍存活");
            assert_ne!(libc::kill(child_pid as i32, 0), 0, "后代 sleep 仍存活");
        }
        let _ = std::fs::remove_file(&marker_path);
    }
}

/// 该路径是否像一个「本检出」的项目根。
///
/// 判据刻意**不看平台专属文件**：此前校验的是 `scripts/dev-launcher.ps1`
/// 是否存在，于是 Linux/macOS 上 `resolve_project_root()` 永远返回空串 ——
/// 启动页读不到 `run/launch-status.json`、壳日志落不到 `log/current/shell/`，
/// 表现为「启动页一直转圈 + 没有日志可查」，而根因只是判据绑在了 Windows 上。
/// 现在认两个**跨平台都存在**的仓库标识文件：`package.json`（必需）+
/// `scripts/dev-launcher.mjs`（启动编排器的唯一实现；`.ps1` 只是它的 Windows
/// 调用入口，因此**不再**作为判据 —— 判据绑在入口形态上，就会在换入口时又静默
/// 失效一次）。
fn looks_like_project_root(dir: &std::path::Path) -> bool {
    dir.join("package.json").is_file() && dir.join("scripts").join("dev-launcher.mjs").is_file()
}

/// 从某个起点向上找最近的检出根（含起点自身）。
///
/// **必须逐级上溯，不能只看起点这一层**：规范里唯一入口的落位是
/// `src-tauri/target/release/app.exe`（§1，`start-tauri.ps1` 也据此拼路径），
/// 而 `package.json` 在**上溯三级**的地方。旧实现只查 `exe.parent()`（= `target/release`），
/// 于是「按文档落位双击」这条**唯一**的启动路径永远推不出项目根 —— 表现是本文件的
/// `get_launch_status` 回「项目根未推导出来」、启动页永远停在 0%、壳日志也落不了盘，
/// 而根因只是这一层没往上走（ISSUE #784 手验反馈：反复出现同一句提示）。
///
/// 上溯而不是「拼 `../..`」：拼死层数等于把「壳产物落在哪儿」这条会变的形态
/// 写进判据 —— 换一次产物布局（或 cargo 的 target-dir 被改）就静默失效一次，
/// 正是 `looks_like_project_root` 上一条注释里踩过的坑。上溯的代价是每层两次
/// `is_file`，而它只在启动时跑一次。
fn find_project_root_from(start: &std::path::Path) -> Option<std::path::PathBuf> {
    let mut dir = Some(start);
    while let Some(current) = dir {
        if looks_like_project_root(current) {
            return Some(current.to_path_buf());
        }
        dir = current.parent();
    }
    None
}

/// 解析项目根：先看 exe 是否处于安装态 standalone 布局（有内嵌 `static/server.js`
/// 载荷就固定没有源码检出根，忽略外部环境变量与 cwd），否则从 launcher 传入的
/// `COMFYAPP_PROJECT_ROOT` 读取已校验的检出根，再由 exe 所在目录逐级上溯。
///
/// **不再把 cwd 当候选**：安装版从另一个代码检出目录作为工作目录启动时，cwd 上溯
/// 会把那个无关检出误判成本次壳的项目根，进而把启动模式劫持成 `prebuilt` 去拉
/// 别的仓库的编排器。cwd 只保留在诊断提示里，不参与任何身份 / 模式判定。
fn resolve_project_root() -> String {
    let env_root = std::env::var("COMFYAPP_PROJECT_ROOT").ok();
    let exe = std::env::current_exe().ok();
    find_project_root_from_env_and_exe(env_root.as_deref(), exe.as_deref())
}

/// 项目根推导的纯判据（可注入 env / exe 路径做安装目录布局回归）。
fn find_project_root_from_env_and_exe(
    env_root: Option<&str>,
    exe_path: Option<&std::path::Path>,
) -> String {
    if let Some(exe) = exe_path {
        if let Some(dir) = exe.parent() {
            if crate::single_instance::installed_standalone_layout(dir) {
                return String::new();
            }
        }
    }
    if let Some(root) = env_root {
        if looks_like_project_root(std::path::Path::new(root)) {
            return root.to_string();
        }
    }
    if let Some(exe) = exe_path {
        if let Some(dir) = exe.parent() {
            if let Some(found) = find_project_root_from(dir) {
                return found.to_string_lossy().to_string();
            }
        }
    }
    String::new()
}

/// 把推导出的检出根**回填进自己的环境变量**，供「比它更早的读取点」使用。
///
/// 为什么必须有这一步：`single_instance::identity_root()`（单实例身份 + 端口推导的
/// 锚点）在 `run()` 的**第一行**就被读走 —— 那时还没有人给过它项目根，它只能退回
/// cwd；而双击场景的 cwd 往往是 `C:\Windows\System32`（explorer 启动），于是
/// 身份锚点与端口推导**双双落在一个与检出无关的路径上**：同一检出双击第二次
/// 认不出第一次（单实例失效、叠加窗口），推导端口也不是 dev server 真正在听的
/// 那个（启动页永远等不到就绪）。原先这两个值由 Python 启动器注入，启动器随
/// ISSUE #784 移除后就成了无主字段。
///
/// 回填的语义是「壳自己就是那个注入者」：只在变量**缺席**时才写，不覆盖外部显式
/// 注入的值 —— `COMFYAPP_PROJECT_ROOT` 仍是「谁起的壳」的一手证据
/// （`LaunchContext::self_launch` 的判据就挂在它缺席与否上）。
///
/// 因此调用点必须是「先捕获 `self_launch` → 再回填」（见 `run()`）：
/// 顺序反过来会把那条判据变成永远为假的常量，双击链路于是不再自编排。
/// 回填动作的**进程内唯一写入闸**（ISSUE #4346）：与启动模式那份同一取向，
/// `set_var` 至多执行一次，「启动期单线程」从注释里的假设变成结构保证。
static PROJECT_ROOT_PUBLISHED: std::sync::OnceLock<()> = std::sync::OnceLock::new();

fn publish_project_root_env(root: &str) {
    if root.is_empty() {
        return;
    }
    PROJECT_ROOT_PUBLISHED.get_or_init(|| {
        if let Ok(existing) = std::env::var("COMFYAPP_PROJECT_ROOT") {
            if !existing.trim().is_empty() {
                return; // 外部注入优先：不覆盖「谁起的壳」这条一手证据
            }
        }
        // SAFETY：写入被 [`PROJECT_ROOT_PUBLISHED`] 收敛为至多一次（ISSUE #4346），
        // 并发写不可能发生；首写处于启动期，此刻没有并发读环境变量的路径。
        std::env::set_var("COMFYAPP_PROJECT_ROOT", root);
    });
}

/// 把壳自己的 exe 路径发布给下游（编排器 → dev server → 服务生命周期）。
///
/// 保活服务必须经壳的 CLI 形态拉起才能逃出 `KILL_ON_JOB_CLOSE` 的 job（见
/// `detached_spawn` 模块头），而「壳在哪」只有壳自己知道：编排器由壳拉起、dev
/// server 由编排器拉起，因此这一行写下的变量会顺着链传下去。
///
/// 与 `publish_project_root_env` 同一时机（启动期、建窗口之前）写入。
/// 壳 exe 路径的**进程内唯一写入闸**（ISSUE #4346，理由同上）。
static SHELL_EXE_PUBLISHED: std::sync::OnceLock<()> = std::sync::OnceLock::new();

fn publish_shell_exe_env() {
    SHELL_EXE_PUBLISHED.get_or_init(|| {
        if let Ok(exe) = std::env::current_exe() {
            // SAFETY：写入被 [`SHELL_EXE_PUBLISHED`] 收敛为至多一次（ISSUE #4346）；
            // 首写处于启动期，此刻没有并发读环境变量的路径。
            std::env::set_var("COMFYAPP_SHELL_EXE", exe);
        }
    });
}

/// 日志插件：开发模式走 stdout（launcher 已把 stderr 重定向进
/// log/current/launcher/dev-launcher-stderr.log）；生产模式额外落一份壳自持日志到
/// log/current/shell/shell.log（standalone 双击无 launcher 重定向时的兜底落盘，见
/// launch-and-build.md §4 日志布局：按子系统分区，新增 shell 子系统）。
#[cfg(not(debug_assertions))]
fn build_log_plugin(project_root: &str) -> tauri::plugin::TauriPlugin<Wry> {
    // 保留 stdout/stderr：launcher 下壳 stderr 被重定向进 dev-launcher-stderr.log；
    // release（windows_subsystem）下无控制台，std 对无效 stdio 句柄静默丢弃，写之无害。
    // 生产模式另落一份壳自持日志到 `log/current/shell/shell.log`——standalone 双击无
    // launcher 重定向，壳若在 launcher 之外崩溃仍有日志可查（launch-and-build.md §4：
    // 按子系统分区）。
    //
    // 这份日志**不能走插件的 Folder target**（#3574）：它把文件句柄一直攥到进程
    // 退出，而 `current/` 会被编排器整目录清空（启动时的崩溃补做、退出时的收包）；
    // 清空一发生，句柄就指向已删除的文件，此后所有写入静默丢失——壳日志冻在启动
    // 头几行，navigate_to_app / 窗口交换等全程不可观测。改走自定义 fern 分发 +
    // 按次开合的 [`shell_launch::ResilientShellLog`]：插件的总格式化管线原样生效
    // （行形态不变），落盘换成每次按路径重开，目录被清了下一行自己重建。
    // 大小上限见 `shell_launch::SHELL_LOG_MAX_BYTES`。
    let mut targets = vec![
        tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
        tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stderr),
    ];
    if !project_root.is_empty() {
        // fern 经 tauri-plugin-log 的 re-export 使用（`tauri_plugin_log::fern`），
        // 与插件内部分发共用同一版本，不新增直接依赖。
        targets.push(tauri_plugin_log::Target::new(
            tauri_plugin_log::TargetKind::Dispatch(tauri_plugin_log::fern::Dispatch::new().chain(
                tauri_plugin_log::fern::Output::writer(
                    Box::new(shell_launch::ResilientShellLog::new(
                        shell_launch::shell_log_path(project_root),
                    )),
                    "\n",
                ),
            )),
        ));
    }
    tauri_plugin_log::Builder::new()
        .level(log::LevelFilter::Info)
        .timezone_strategy(tauri_plugin_log::TimezoneStrategy::UseLocal)
        .targets(targets)
        .build()
}

#[cfg(debug_assertions)]
fn build_log_plugin(_project_root: &str) -> tauri::plugin::TauriPlugin<Wry> {
    // dev 模式：壳日志由 launcher 把 stderr 重定向进 log/current/launcher/，无需壳自持文件。
    // 时区同样固定 UseLocal（理由见 release 分支的注释）。
    tauri_plugin_log::Builder::new()
        .level(log::LevelFilter::Info)
        .timezone_strategy(tauri_plugin_log::TimezoneStrategy::UseLocal)
        .targets([
            tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
            tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stderr),
        ])
        .build()
}

/// 窗口状态插件要记忆 / 还原的维度。
///
/// 保存与还原**必须同源**：壳自己在建窗那一刻调 `restore_state` 时传的就是它
/// （见 `apply_saved_main_window_state`），这里分叉会出现「记得住、还原不回来」
/// 这种最难查的形态。
fn window_state_flags() -> WindowStateFlags {
    WindowStateFlags::SIZE | WindowStateFlags::POSITION | WindowStateFlags::MAXIMIZED
}

/// 窗口状态持久化：记忆 main / comfyui 窗口的位置、尺寸与最大化，重启后还原。
/// 刻意排除 VISIBLE——本壳的 main 窗由「启动页 → 导航 → 交换」流程控制显隐，
/// 交给插件自动 show 会破坏隐藏待命语义（见 run() 里对 main 的 visible(false)）。
/// splash 只做进度展示，无记忆需求，deny 掉。
///
/// **main 的初始还原也交给壳自己做**（`skip_initial_state`）：插件的还原发生在
/// 「窗口就绪」那一刻，而它的 `maximized` 分支是 `window.maximize()` —— Windows
/// 上这个调用**自带显示语义**，会把一个还该隐藏的主窗显示出来。实测
/// （2560x1600）：t=+2.7s 出现一个铺满屏幕的可见主窗（(-11,-11,2582,1550)），
/// 95ms 后被建窗流程重新隐藏，用户看到的就是「启动页之外整屏闪一下」。
/// 套用几何的位置改到建窗那一刻并由壳立刻收回隐藏态，见
/// `apply_saved_main_window_state`。
fn build_window_state_plugin() -> tauri::plugin::TauriPlugin<Wry> {
    tauri_plugin_window_state::Builder::default()
        .with_denylist(&["splash"])
        .skip_initial_state("main")
        .with_state_flags(window_state_flags())
        .build()
}

// 壳层单实例保护已按检出隔离（src-tauri/src/single_instance.rs）：launcher
// （CreateMutexW）只保护「双击启动」这一层；当 app.exe 被直接拉起（standalone
// 双击、launcher 已退而壳还活着）时仍可能叠加窗口。把单实例下沉到壳进程，
// 二次实例在 run() 早期退出并通知首实例唤起主窗口。

/// 托盘图标 id（应用退出时用同一 id 查回托盘对象）。
const TRAY_ID: &str = "comfyapp-tray";

/// 主窗关闭行为（ISSUE #4680）：读应用设置 `data/app-settings.json` 的
/// `closeKeepTray`——true = 关主窗只隐藏窗口，应用与后台服务继续运行，
/// 托盘图标保留；false（缺省 / 文件缺失 / 解析失败）= 维持「关窗即退出」。
/// 每次关窗现读（设置保存后立即生效，不做缓存）；设置损坏时回落现状，
/// 不让一份坏文件把「关窗」变成「关不掉」。
fn close_keep_tray_enabled(root: &str) -> bool {
    let path = std::path::Path::new(root)
        .join("data")
        .join("app-settings.json");
    let Ok(raw) = std::fs::read_to_string(path) else {
        return false;
    };
    serde_json::from_str::<serde_json::Value>(&raw)
        .ok()
        .and_then(|v| v.get("closeKeepTray").and_then(|value| value.as_bool()))
        .unwrap_or(false)
}

/// 退出前确认（ISSUE #7172）。
///
/// ## 口径（与 docs/standards/launch-and-build.md §1.9 同一份）
///
/// 「有在跑任务」= 前端上报的在跑任务数 > 0（`report_active_tasks`；值是
/// `GET /api/comfy/queue` 的 `running` + `queued` + `comfy.pending`，与队列页 /
/// 状态栏同源）。**无任务 / 从未上报（页面还没起来 / 旧壳）= 不拦**，维持
/// 「关窗即退出」。
///
/// 判据钉在主窗 `CloseRequested`（没开 `closeKeepTray` 那支）与托盘「退出」：
/// 有在跑任务时 `api.prevent_close()` 拦下，向主窗发
/// `shell:exit-confirm-requested` 让前端弹确认框：
///   · 前端收到事件先 `ack_exit_confirm(seq)` 回声再弹框；回声前超过
///     [`EXIT_CONFIRM_ACK_TIMEOUT`] 壳自动放行退出 —— 页面挂了 / 没挂监听器时
///     不许把「关窗」变成「关不掉」；
///   · 用户点「仍然退出」→ `confirm_exit` → `app.exit(0)`；点「继续运行」/关掉
///     弹框 → `cancel_exit`（撤挂起，下次再请求退出会重新问）；
///   · 弹框期间任务跑完（前端上报 0）→ 挂起自动撤掉，不再拦。
#[derive(Default)]
struct ExitGuardState {
    /// 前端最近一次上报的在跑任务数（0 = 无在跑任务）。
    running_tasks: u32,
    /// 提示序号：每发一条新提示 +1，超时线程靠它认「这一轮提示还是不是当前那一轮」。
    seq: u64,
    /// 挂起中的确认提示（`None` = 当前没有在等用户确认）。
    pending: Option<PendingExitPrompt>,
}

struct PendingExitPrompt {
    seq: u64,
    /// 前端已回声「确认框已显示」：回声之后不再自动放行，一直等用户决定。
    acknowledged: bool,
}

/// 提示发出后等前端回声的上限（见 [`intercept_exit_for_running_tasks`]）。
const EXIT_CONFIRM_ACK_TIMEOUT: Duration = Duration::from_secs(2);

/// 壳 → 前端的退出确认事件名（前端 `src/lib/shell/exit-guard-client.ts` 同一字面量）。
const EXIT_CONFIRM_EVENT: &str = "shell:exit-confirm-requested";

/// [`ExitGuardState::begin_prompt`] 的三态结果。
enum ExitPromptDecision {
    /// 不拦：没有在跑任务。
    AllowExit,
    /// 拦下并发出新提示：`seq` 给前端回声用、`running_tasks` 写进弹框文案。
    Issue { seq: u64, running_tasks: u32 },
    /// 已有一条挂起的提示：不重复发事件，但这次退出请求仍要拦下。
    AlreadyPending,
}

impl ExitGuardState {
    /// 前端上报在跑任务数。归零时顺手撤掉挂起的提示（任务都跑完了，没必要再问）。
    fn set_running_tasks(&mut self, count: u32) {
        self.running_tasks = count;
        if count == 0 {
            self.cancel();
        }
    }

    /// 退出请求进门时的判决（见 [`ExitPromptDecision`]）。
    fn begin_prompt(&mut self) -> ExitPromptDecision {
        if self.running_tasks == 0 {
            return ExitPromptDecision::AllowExit;
        }
        if self.pending.is_some() {
            return ExitPromptDecision::AlreadyPending;
        }
        self.seq = self.seq.wrapping_add(1);
        self.pending = Some(PendingExitPrompt {
            seq: self.seq,
            acknowledged: false,
        });
        ExitPromptDecision::Issue {
            seq: self.seq,
            running_tasks: self.running_tasks,
        }
    }

    /// 前端回声「确认框已显示」。序号对得上才认（过期回声不误标新一轮）。
    fn acknowledge(&mut self, seq: u64) -> bool {
        match self.pending.as_mut() {
            Some(pending) if pending.seq == seq => {
                pending.acknowledged = true;
                true
            }
            _ => false,
        }
    }

    /// 超时线程的判决：返回 `true` = 这一轮提示一直没人回声 ⇒ 自动放行退出。
    /// 已回声 / 已撤销 / 已换成新一轮的提示一律 `false`（不替用户做决定）。
    fn allow_after_ack_timeout(&mut self, seq: u64) -> bool {
        match self.pending.as_ref() {
            Some(pending) if pending.seq == seq && !pending.acknowledged => {
                self.pending = None;
                true
            }
            _ => false,
        }
    }

    /// 撤销挂起的提示（用户点「继续运行」/ 关掉弹框 / 任务清零）。
    fn cancel(&mut self) {
        self.pending = None;
    }
}

/// 退出前二次确认（ISSUE #7172）：有在跑任务时拦下这次退出并让前端弹确认框。
///
/// 返回 `true` = 已拦下（`CloseRequested` 要 `api.prevent_close()`、托盘「退出」
/// 不调 `app.exit(0)`）；`false` = 按原语义退出（无任务 / 从未上报 / 事件发不
/// 出去）。口径与状态机见 [`ExitGuardState`]。
fn intercept_exit_for_running_tasks(app: &tauri::AppHandle, source: &str) -> bool {
    let decision = {
        let state = app.state::<AppState>();
        let mut guard = state
            .exit_guard
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.begin_prompt()
    };
    match decision {
        ExitPromptDecision::AllowExit => false,
        ExitPromptDecision::AlreadyPending => true,
        ExitPromptDecision::Issue { seq, running_tasks } => {
            log::info!(
                "[ComfyAPP] exit requested with {running_tasks} active task(s) via {source}; waiting for user confirmation (seq={seq})"
            );
            // 确认框在主窗里：托盘退出时主窗可能已隐藏（closeKeepTray）或最小化，
            // 不把它带出来，用户看不到问题、只能等 2 秒超时后静默退出。窗口已可见时
            // 这次调用是幂等的（不重放显示动作）。
            show_main_window_without_focus(app, true);
            let payload = serde_json::json!({
                "seq": seq,
                "runningTasks": running_tasks,
                "source": source,
            });
            if let Err(error) = app.emit_to(
                tauri::EventTarget::webview_window("main"),
                EXIT_CONFIRM_EVENT,
                payload,
            ) {
                // 事件发不出去（主窗已不在 / 序列化失败）：前端根本收不到，白等
                // 超时没有意义 —— 撤掉挂起并按原语义放行退出。
                log::warn!(
                    "[ComfyAPP] failed to emit {EXIT_CONFIRM_EVENT} ({error:?}); exiting without confirmation"
                );
                let state = app.state::<AppState>();
                let mut guard = state
                    .exit_guard
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                guard.cancel();
                return false;
            }
            let handle = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(EXIT_CONFIRM_ACK_TIMEOUT);
                let allow = {
                    let state = handle.state::<AppState>();
                    let mut guard = state
                        .exit_guard
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                    guard.allow_after_ack_timeout(seq)
                };
                if allow {
                    log::warn!(
                        "[ComfyAPP] exit confirmation was not acknowledged within {}ms; exiting anyway",
                        EXIT_CONFIRM_ACK_TIMEOUT.as_millis()
                    );
                    handle.exit(0);
                }
            });
            true
        }
    }
}

/// 系统托盘：应用以「不抢前台」方式显示时，用户从任务栏点开过就不需要它，
/// 但「启动完成后窗口在任务栏、用户又切走了」这类场景需要一个稳定的唤起入口，
/// 因此常驻一个最小托盘——左键单击把主窗口带回前台，右键给出显示/退出。
/// 托盘是窗口的附属入口，不改变窗口关闭语义（关主窗即退出应用）。
fn build_tray(app: &tauri::AppHandle) -> Result<(), String> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let open_item = MenuItem::with_id(app, "open-main", "打开主界面", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let quit_item =
        MenuItem::with_id(app, "quit", "退出", true, None::<&str>).map_err(|e| e.to_string())?;
    let menu = Menu::with_items(app, &[&open_item, &quit_item]).map_err(|e| e.to_string())?;

    let Some(icon) = app.default_window_icon() else {
        // 图标资源缺失（bundle icons 被改坏）只该让托盘缺位，不该让 setup 阶段的
        // unwrap 把整个应用带走（ISSUE #4214；调用方本来就按 WARN 兜底）。
        return Err("默认窗口图标缺失：请检查 tauri.conf.json 的 bundle.icons 配置".to_string());
    };

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon.clone())
        .tooltip("Comfy APP")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open-main" => show_main_window_without_focus(app, true),
            // 托盘「退出」与关窗同一条判据（ISSUE #7172）：有在跑任务时先弹确认
            // （拦截成功 = 不退出，等用户决定），不直接 exit(0)。
            "quit" if intercept_exit_for_running_tasks(app, "tray-quit") => {}
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            // 只响应「单击左键后抬起」：双击会先产生一次单击，重复唤起无副作用。
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window_without_focus(tray.app_handle(), true);
            }
        })
        .build(app)
        .map_err(|e| e.to_string())?;
    log::info!("[ComfyAPP] tray icon created");
    Ok(())
}

/// 启动页窗口尺寸（逻辑像素）：**窗口即内容**，不铺满屏幕。
///
/// 为什么要收成一条窄条（ISSUE #412）：启动页此前按「窗口越大、日志一行越
/// 能放全」的思路给到 1680×1000 并带原生标题栏，于是在 2K/4K 屏上启动时
/// 会出现一大片既没有内容、也没有用途的空白（卡片只有 720/1400 宽，垂直方向
/// 更是大片留白），观感上像「弹了个空窗口」。现在的取向是：
///
/// - 窗口初始尺寸 = 内容卡片的宽度（+ 窗口内边距），高度 = 收起日志时的
///   卡片高度，位置居中——启动期只占屏幕一小块，不打扰后面的工作；
/// - 关掉原生装饰（`decorations: false`），最小化 / 关闭由**启动页自身的
///   标题行**提供（页面右上角），不再为三个系统按钮多留一条标题栏；
/// - 上限仍取当前显示器可用区域（宽高各留 48px 边距，与页面自身的
///   `min(100vw - 48px)` 同口径）：小屏不越界，尺寸不够时由页面继续收；
/// - 展开日志后页面会把窗口调到 SPLASH_WINDOW_SIZE_EXPANDED，仍是「内容多大、
///   窗口多大」。
///
/// 高度 200 的出处（#4638）：紧凑档只摆「标题行 + 阶段 + 消息（两行余量）+
/// 服务端动态 + 页脚（查看日志 / 耗时）」五件（#4588 撤掉逐段耗时条与总进度条，
/// 分解保留在应用内「查看日志」的启动时间线里），高度按这份内容的实际占位给足——
/// 300 时页脚上方会留出约 120px 空白带，收到 200 贴合内容。
const SPLASH_WINDOW_SIZE: (f64, f64) = (560.0, 200.0);

/// 展开日志后的窗口尺寸（对应页面里「展开日志」那一档，见 splash.html）。
const SPLASH_WINDOW_SIZE_EXPANDED: (f64, f64) = (1424.0, 788.0);

/// 主窗首帧看护的快段间隔（见 watch_main_first_paint 的注释）。
/// 「上限 × 间隔」的旧形状（PROBE_ATTEMPTS × PROBE_INTERVAL_MS）随 #2192 退役：
/// 预算由 `poll_clock::PollClock` 按墙钟持有（120s），拍数不再承重。
const PROBE_INTERVAL_MS: u64 = 250;

/// 注入主窗的加载占位（**纯 ASCII**：与 splash-assets 同一条约束——Tauri 的
/// asset 处理器按字节切响应体补 nonce，多字节字符会让切片落到字符内部）。
///
/// 为什么占位由壳注入而不是让应用自己渲染：导航一发起，WebView2 就已把主窗
/// 画面切到空白/错误页，应用那一端此刻连首帧都还没画出来；能抢在它前面的只有
/// 壳侧注入。注入时机是**首帧看护**发现「应用文档还没出现」时（见
/// watch_main_first_paint）；占位自带的重贴定时器由应用在根布局挂载时收掉
/// （`clearLaunchLoadingStub`，见 src/lib/shell/desktop-shell-client.ts），
/// 因此它不会盖住真界面。
const MAIN_LOADING_STUB_JS: &str = r#"
(function () {
  function paint() {
    try {
      var doc = document;
      if (!doc || !doc.documentElement || !doc.body) return;
      if (doc.getElementById('__comfyapp_loading_stub')) return;
      doc.documentElement.style.background = '#151320';
      var box = doc.createElement('div');
      box.id = '__comfyapp_loading_stub';
      box.style.cssText =
        'position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;' +
        'justify-content:center;flex-direction:column;gap:12px;background:#151320;' +
        'color:#E5E5E7;font-family:"Microsoft YaHei",system-ui,sans-serif;font-size:13px';
      box.innerHTML =
        '<div style="font-size:15px;font-weight:600;color:#7C5CFC">Comfy APP</div>' +
        '<div id="__comfyapp_loading_text">Application is loading, please wait...</div>';
      doc.body.appendChild(box);
    } catch (e) {}
  }
  paint();
  // The embedded error page replaces the whole DOM (taking the stub with it)
  // while WebView2 still reports a finished navigation - without repainting the
  // user sees that error page again. The timer belongs to the navigation that
  // got the stub; the real app page clears it on mount (see the Rust comment
  // above main_window_clear_loading_stub).
  try {
    if (window.__comfyappStubTimer) clearInterval(window.__comfyappStubTimer);
    window.__comfyappStubTimer = setInterval(paint, 400);
    setTimeout(function () {
      if (window.__comfyappStubTimer) clearInterval(window.__comfyappStubTimer);
      window.__comfyappStubTimer = 0;
    }, 20000);
  } catch (e) {}
})();
"#;

/// 让**应用自己**清掉注入的加载占位。
///
/// 注入的开头开了一个每 400ms 重新贴一次占位的定时器（内嵌错误页会换掉整个
/// DOM），它属于**被注入的那次导航**；应用页面加载之后必须把它关掉，否则占位
/// 会在应用首帧画好之后又盖回来。应用侧无从知道这个定时器的存在（它只认一个
/// 固定在窗口上的标记），而清理代码只有一行，因此放在前端根布局里——
/// 判据与调用点见 src/app/layout.tsx 的 clearLaunchLoadingStub。
fn main_window_clear_loading_stub(win: &tauri::WebviewWindow, phase: &str) {
    // 清理脚本用 concat! 分组拼出来，避免在源码里出现一行的超长字符串字面量
    // （可读性差，且编辑器/格式化工具会把行折得看不出结构）。
    let clear_js = concat!(
        "try { if (window.__comfyappStubTimer) { ",
        "clearInterval(window.__comfyappStubTimer); window.__comfyappStubTimer = 0; } ",
        "var el = document.getElementById('__comfyapp_loading_stub'); ",
        "if (el && el.parentNode) el.parentNode.removeChild(el); } catch (e) {}",
    );
    if let Err(e) = win.eval(clear_js) {
        log::debug!("[ComfyAPP] clear loading stub failed at {}: {:?}", phase, e);
    }
}

/// 交接完成后本地服务退出时贴在错误页上的占位。
///
/// 与启动占位不同，这里不能只说「加载中」——用户看到的是「服务没了，壳还在等
/// 恢复」。原生标题栏仍由 `show_native_title_bar_while_offline` 借出来，关闭
/// 入口不会被占位盖住。
const MAIN_OFFLINE_STUB_JS: &str = r#"
(function () {
  function paint() {
    try {
      var doc = document;
      if (!doc || !doc.documentElement || !doc.body) return;
      if (doc.getElementById('__comfyapp_offline_stub')) return;
      doc.documentElement.style.background = '#151320';
      var box = doc.createElement('div');
      box.id = '__comfyapp_offline_stub';
      box.style.cssText =
        'position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;' +
        'justify-content:center;flex-direction:column;gap:12px;background:#151320;' +
        'color:#E5E5E7;font-family:"Microsoft YaHei",system-ui,sans-serif;font-size:13px;text-align:center;padding:24px';
      box.innerHTML =
        '<div style="font-size:15px;font-weight:600;color:#7C5CFC">Comfy APP</div>' +
        '<div>本地服务已退出，正在等待恢复…</div>' +
        '<div style="color:#9CA3AF">服务恢复后会自动回到应用界面；也可通过标题栏关闭应用。</div>';
      doc.body.appendChild(box);
    } catch (e) {}
  }
  paint();
  try {
    if (window.__comfyappOfflineStubTimer) clearInterval(window.__comfyappOfflineStubTimer);
    window.__comfyappOfflineStubTimer = setInterval(paint, 1000);
  } catch (e) {}
})();
"#;

/// 让错误页显示「本地服务已退出，正在等待恢复」而不是 Edge 的 ERR_CONNECTION_REFUSED。
///
/// 调用方必须同时恢复原生标题栏：占位只覆盖客户区，标题栏上的关闭按钮仍是出口。
fn main_window_show_offline_stub(win: &tauri::WebviewWindow) {
    if let Err(e) = win.eval(MAIN_OFFLINE_STUB_JS) {
        log::warn!("[ComfyAPP] offline loading stub eval failed: {:?}", e);
    }
}

/// 探测主窗 URL 是否已经换成应用地址。
///
/// 判据是 **URL 离开 about:blank**，而不是「匹配某个端口」：把 URL 判据写死成
/// 某个端口，换端口 / 换模式（standalone 自选端口）就会静默失效，而这里真正要
/// 区分的只有「还没导航过去」与「已经在应用上了」两种。
fn is_app_url(url: &str) -> bool {
    url.starts_with("http://") || url.starts_with("https://")
}

/// 主窗是否已经渲染出应用文档（而不是空白 / 内嵌错误页）。
fn app_document_shown(handle: &tauri::AppHandle) -> bool {
    handle
        .get_webview_window("main")
        .map(|w| w.eval("1").is_ok())
        .unwrap_or(false)
}

/// 按当前显示器可用区域收一次尺寸（不越界）。
fn clamp_to_monitor(app: &tauri::AppHandle, size: (f64, f64)) -> (f64, f64) {
    let (mut width, mut height) = size;
    let Ok(Some(monitor)) = app.primary_monitor() else {
        log::warn!("[ComfyAPP] primary monitor unavailable, keeping requested splash size");
        return (width, height);
    };
    let scale = monitor.scale_factor();
    let available = monitor.size().to_logical::<f64>(scale);
    let max_width = (available.width - 48.0).max(640.0);
    let max_height = (available.height - 48.0).max(480.0);
    if width > max_width || height > max_height {
        log::info!(
            "[ComfyAPP] splash window clamped to monitor: {:.0}x{:.0} (available {:.0}x{:.0})",
            width.min(max_width),
            height.min(max_height),
            available.width,
            available.height
        );
    }
    width = width.min(max_width);
    height = height.min(max_height);
    (width, height)
}

/// 启动页初始尺寸：紧凑的一条，受显示器约束（见 SPLASH_WINDOW_SIZE）。
fn splash_window_size(app: &tauri::AppHandle) -> (f64, f64) {
    clamp_to_monitor(app, SPLASH_WINDOW_SIZE)
}

/// 本次启动的形态：项目根、应用 URL、启动模式与前台开关。
///
/// 收成一个结构而不是在 `run()` 里摊开四个局部量：这些值**互相**决定解读方式
/// （`launch_mode` 缺席才谈得上自编排；自编排又决定前台默认值），摊平写会让
/// 「谁先谁后」只能靠阅读顺序维持。读环境变量这件事也在这里收口。
struct LaunchContext {
    project_root: String,
    app_url: String,
    /// 主窗「首帧看护」要不要注入加载占位：dev / prebuilt 下应用首帧必然晚于
    /// 导航（要等 next dev 首编译），而 standalone 的内嵌 server 随壳一起就绪，
    /// 注入占位只会白闪一下（见 `watch_main_first_paint`）。
    /// 值由**已定好的**启动模式推导（`collect` 的入参），不再自己读环境变量。
    expect_slow_first_paint: bool,
    /// 本次是不是「双击壳」这条链路（= 没有人替壳做过编排决策）。
    ///
    /// 判据是 `COMFYAPP_PROJECT_ROOT` 缺席：它是**壳内所有编排决策的前置条件**
    /// （端口推导、单实例按检出隔离、编排脚本与日志路径都以它为锚点），只有壳自己
    /// 从 exe 位置推导出项目根时才会缺席 —— 那正是「双击 `target/release/app.exe`」。
    /// 用它而不是「`COMFYAPP_LAUNCH_MODE` 缺席」，是因为那条环境变量**由壳自己写**
    /// （`ensure_launch_mode`），拿一个自己刚写的值当「有没有外部注入者」的判据，
    /// 等于把结论当前提。
    self_launch: bool,
    foreground: bool,
}

impl LaunchContext {
    /// 按「单实例 → 路径 → 环境」的顺序收集。
    ///
    /// 双击壳时编排由壳自己补：起 dev-launcher.mjs、等它把服务拉起来、再把主窗
    /// 导航过去（见 `start_own_orchestrator`）。判据见 `self_launch` 字段。
    /// **release 才做**：debug 下的壳归 `pnpm tauri dev` 管，那时 dev server 由
    /// beforeDevCommand 起着，壳再抢一次编排就会两边争同一个端口。
    ///
    /// `self_launch` 由 `run()` 在**回填环境变量之前**捕获后传进来（见
    /// `publish_project_root_env`）：判据是「本次双击有没有外部注入者」，
    /// 而回填之后这个判据就永远为假了 —— 在 collect 里重算等于把判据变成常量。
    ///
    /// `launch_mode` 同样由调用方给：它此刻**已经定过**（`run()` 在建启动页之前
    /// 调 `ensure_launch_mode`）。原先这里自己读环境变量，而那一轮读发生在写入之前，
    /// 于是永远读到空串、`expect_slow_first_paint` 永远为真 —— standalone 也照注入
    /// 占位，正是本字段注释说要避免的白闪。
    fn collect(self_launch: bool, launch_mode: &str) -> Self {
        let project_root = resolve_project_root();
        // 回环主机写 127.0.0.1 不写 localhost（硬规则 20）：dev server 按显式
        // `-H 127.0.0.1` 起在 IPv4 上，导航 URL 也用同一地址，别让壳自己拼出
        // 一份「localhost」（会先解析成 ::1，见 tcp_probe 的 ISSUE #4328 注）。
        // 生产模式在 spawn_sidecar 中更新为实际 sidecar 端口。
        let app_url =
            std::env::var("COMFYAPP_DEV_URL").unwrap_or_else(|_| default_dev_url("127.0.0.1"));
        if self_launch {
            log::info!(
        "[ComfyAPP] no external launcher owns this process (COMFYAPP_PROJECT_ROOT absent): \
         the shell orchestrates the dev stack itself (single-exe double click, ISSUE #784)"
      );
        }
        // 是否允许启动完成时把应用窗口顶到前台。默认 false（不打断用户正在看的
        // 内容：启动要几十秒，用户常已切去别处）；脚本 / 终端调用可注入
        // COMFYAPP_FOREGROUND=1 覆盖。真正的「唤起」走壳自己的第二个进程
        // （single_instance 的 focus 通道），见 docs/standards/launch-and-build.md §1.3。
        let foreground = shell_launch::read_foreground_env()
            .unwrap_or_else(shell_launch::decide_front_when_self_launched);
        Self {
            expect_slow_first_paint: launch_mode != "standalone",
            project_root,
            app_url,
            self_launch,
            foreground,
        }
    }
}

/// 推导项目根、回填给子进程，并回答「本次是不是双击壳」。
///
/// 两件事的**顺序**是判据本身：`self_launch` 挂在 `COMFYAPP_PROJECT_ROOT` 缺席上
/// （见 `LaunchContext::self_launch`），而回填会让它永远不再缺席 —— 先回填再判
/// 等于把判据变成常量。回填又必须早于任何后续读取点：单实例身份与端口推导
/// （`single_instance::identity_root`）紧接着就要用，双击场景下这是唯一一次机会
/// （见 `publish_project_root_env` 的注释）。
fn claim_project_root_env() -> (String, bool) {
    let resolved_root = resolve_project_root();
    let self_launch = cfg!(not(debug_assertions))
        && std::env::var("COMFYAPP_PROJECT_ROOT").is_err()
        && !resolved_root.is_empty();
    publish_project_root_env(&resolved_root);
    publish_shell_exe_env();
    (resolved_root, self_launch)
}

/// 同一检出的壳是否已经在前台跑着（§1.4 按检出单实例）。
///
/// 是 → 向它发「唤起前台」事件并让本进程退出：不同检出的壳互不可见、各自独立
/// 运行，而同一检出起两份会让两边争同一个库与同一批端口。
/// 判据必须在**建任何窗口之前**问一次——窗口一出现，第二个壳就已经在打扰用户了。
///
/// 这条判定**没有例外分支**：自编排链路（§1.5）里编排器不再起第二个壳（拉起它
/// 的那只壳就是本次启动唯一的应用宿主），因此不存在「可以跳过这一问」的壳——
/// 任何 `app.exe`（双击的、脚本拉的）都照常判定。历史上曾给「编排器起的壳」留过
/// 短路（ISSUE #1687），而启动页是声明式窗口、每个壳进程各建一份，那只壳于是
/// 带着一模一样的启动页活了下来：一次双击出现两个启动窗口。
fn another_instance_owns_this_checkout() -> bool {
    if single_instance::another_instance_running() {
        log::info!(
            "[ComfyAPP] another instance of this checkout is running, focus requested and exiting \
       (this launch did not start a window; the running instance was brought to front)"
        );
        return true;
    }
    false
}

/// CLI 形态（保活拉起的中介）必须在**任何**壳初始化之前分叉出去：它只做一次
/// CreateProcess 就退出，不该建窗口、不该认领单实例身份、也不该去拉编排器
/// （见 `detached_spawn` 模块头）。分叉了就整进程退出。
fn exit_if_cli_detached() {
    if let Some(code) = detached_spawn::run_from_args() {
        std::process::exit(code);
    }
}

static PANIC_HOOK_REPORTING: AtomicBool = AtomicBool::new(false);

fn panic_payload_message(payload: &(dyn std::any::Any + Send)) -> &str {
    if let Some(message) = payload.downcast_ref::<&str>() {
        message
    } else if let Some(message) = payload.downcast_ref::<String>() {
        message.as_str()
    } else {
        "<non-string panic payload>"
    }
}

fn format_panic_summary(
    thread: &str,
    location: Option<(&str, u32, u32)>,
    payload: &(dyn std::any::Any + Send),
) -> String {
    let message = panic_payload_message(payload);
    match location {
        Some((file, line, column)) => {
            format!("thread '{thread}' panicked at {file}:{line}:{column}: {message}")
        }
        None => format!("thread '{thread}' panicked: {message}"),
    }
}

/// 装壳级 panic hook：panic 摘要直接落 `shell.log` + `run/launch-status.json`
/// （release 没有控制台，默认 stderr 输出看不到），再交给原有默认 hook。
fn install_panic_hook(project_root: String) {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if PANIC_HOOK_REPORTING.swap(true, Ordering::SeqCst) {
            previous(info);
            return;
        }
        let thread = std::thread::current();
        let thread_name = thread.name().unwrap_or("<unnamed>");
        let location = info
            .location()
            .map(|loc| (loc.file(), loc.line(), loc.column()));
        let summary = format_panic_summary(thread_name, location, info.payload());
        shell_launch::record_shell_panic(&project_root, &summary);
        PANIC_HOOK_REPORTING.store(false, Ordering::SeqCst);
        previous(info);
    }));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    exit_if_cli_detached();
    let (resolved_root, self_launch) = claim_project_root_env();
    install_panic_hook(resolved_root.clone());

    /* 运行模式必须在**建启动页之前**定下来：启动页从建窗那一刻起每 250ms 问一次
     * 状态，而定得太晚就只能按「项目根推不出来」回答（规范 §7.6 第 8 层）。 */
    let launch_mode = shell_launch::ensure_launch_mode(&resolved_root);

    // 按检出单实例（§1.4）：必须在建任何窗口之前判定。
    if another_instance_owns_this_checkout() {
        return;
    }
    // 更新回滚的启动计数与触发前移到 Builder::build 之前：新版本若在建窗前就失败
    // （配置/WebView2/插件初始化等），同样会累计启动尝试并在达到阈值时回滚。
    if run_early_boot_guard(&resolved_root) {
        return;
    }
    let LaunchContext {
        project_root,
        app_url,
        expect_slow_first_paint,
        self_launch,
        foreground,
    } = LaunchContext::collect(self_launch, &launch_mode);

    // 先写本次启动的会话标记，日志面板随后据此只展示本次启动内容。
    // 必须在 build_log_plugin 之前：该函数不依赖日志插件，直接写 shell-launch.log。
    shell_launch::log_session_start(&project_root);

    let app = match build_shell_app(
        &project_root,
        app_url,
        foreground,
        launch_mode,
        expect_slow_first_paint,
        self_launch,
    ) {
        Ok(app) => app,
        Err(e) => {
            let message = format!(
                "Tauri 应用装配失败：{e}\n\
             常见原因是 WebView2 运行时缺失/损坏或应用配置异常：请安装/修复 WebView2 Runtime \
             （https://developer.microsoft.com/microsoft-edge/webview2/）后重试；\
             详见 log/current/shell/shell.log。"
            );
            eprintln!("[ComfyAPP] tauri build failed: {e}");
            shell_launch::mark_launch_failed(&project_root, &message);
            // 本次启动尝试已在 run() 开头计入；这里退出后下次启动继续累计并在
            // 达到阈值时由早期守卫触发回滚，不再依赖进入 setup 才开始计数。
            std::process::exit(1);
        }
    };

    app.run(handle_run_event);
}

/// 装配 Tauri 应用（Builder 链与 setup 闭包）。抽成命名步骤是 `run()` 的
/// 120 行硬闸要求；启动守卫仍在 `run()` 里、调用本函数之前。
fn build_shell_app(
    project_root: &str,
    app_url: String,
    foreground: bool,
    launch_mode: String,
    expect_slow_first_paint: bool,
    self_launch: bool,
) -> Result<tauri::App, tauri::Error> {
    let log_plugin = build_log_plugin(project_root);
    tauri::Builder::default()
        .plugin(build_window_state_plugin())
        .plugin(log_plugin)
        // 应用自更新：设置页「检测更新 / 更新并重启」入口（见 app-update-client.ts）。
        // 更新源与签名公钥在 tauri.conf.json 的 plugins.updater 配置；无有效端点时
        // check() 会返回无更新，前端据此降级提示。
        .plugin(tauri_plugin_updater::Builder::new().build())
        // 进程重启：更新安装完成后调 relaunch 使新版本生效；也供「重启应用」按钮用。
        .plugin(tauri_plugin_process::init())
        // 子进程管理（standalone sidecar 的拉起与回收）：官方 shell 插件按平台
        // 选择机制，跨平台回收不必自己写两套（见 spawn_sidecar / kill_sidecar）。
        // 安全取向：**不把 shell 命令暴露给前端**（caps 里不授 shell:allow-execute /
        // allow-spawn），只有壳内 Rust 代码经 ShellExt 使用，前端窗口拿不到执行能力。
        .plugin(tauri_plugin_shell::init())
        // 两份 project_root：一份进 AppState（命令与 sidecar 回收用），一份留给
        // setup 闭包（自编排要按项目根拼编排脚本路径）。`clone` 是**必要的**——
        // 上面那条 `let LaunchContext { project_root, .. } = ...` 把所有权拆出来了，
        // 而 manage 会把它移进状态里，闭包再引用就是 use-after-move。
        .manage(AppState::new(
            project_root.to_string(),
            app_url,
            foreground,
            launch_mode == "standalone",
        ))
        .invoke_handler(tauri::generate_handler![
            get_launch_status,
            navigate_to_app,
            get_app_url,
            get_launch_log,
            get_launch_log_section,
            get_server_activity,
            get_app_service_exit,
            get_app_service_liveness,
            set_splash_compact,
            win_close,
            win_minimize,
            prepare_app_update,
            mark_app_update_healthy,
            get_app_update_rollback_state,
            open_comfyui_window,
            activate_main_window,
            should_activate_on_launch,
            window_show_diagnostics,
            report_active_tasks,
            ack_exit_confirm,
            confirm_exit,
            cancel_exit,
            open_devtools,
            devtools_available
        ])
        // setup 闭包要求 `'static`：它要活到应用退出，因此引用的局部变量必须**捕获
        // 所有权**（`move`），否则 `expect_slow_first_paint` 这类按值传入的局部量会在
        // 闭包借用检查时直接编译不过（`closure may outlive the current function`）。
        .setup({
            let project_root = project_root.to_string();
            move |app| {
                startup_setup(
                    app,
                    &SetupParts {
                        expect_slow_first_paint,
                        launch_mode,
                        project_root,
                        self_launch,
                    },
                );
                Ok(())
            }
        })
        .build(tauri::generate_context!())
}

/// 早期启动守卫：返回 true 表示本次进程应停止（回滚已触发或回滚失败已报出）。
fn run_early_boot_guard(project_root: &str) -> bool {
    match updater_rollback::early_boot_guard(project_root) {
        updater_rollback::BootGuard::Continue => false,
        updater_rollback::BootGuard::RollbackTriggered => {
            log::warn!("[ComfyAPP] updater rollback triggered, exiting current process");
            true
        }
        updater_rollback::BootGuard::RollbackFailed(message) => {
            shell_launch::mark_launch_failed(project_root, &message);
            std::process::exit(1);
        }
    }
}

/// setup 闭包捕获的运行期量（`move` 语义需要所有权，收成一个传递面）。
struct SetupParts {
    expect_slow_first_paint: bool,
    launch_mode: String,
    project_root: String,
    self_launch: bool,
}

/// setup 闭包的本体（#4412/#4416 之后步骤增多，run() 越过 Rust 120 行硬闸——
/// 收成命名步骤，闭包只保留装配）。
///
/// 顺序是契约：先建启动页（程序化，#4412）并定启动页尺寸，再建隐藏的 main
/// 窗并挂其加载完成回调，接着挂「关启动页 = 放弃启动」与看门狗，最后才是
/// 生产模式 sidecar 与托盘。残留回收与 sidecar 拉起这两段同步重活挪进后台
/// 线程（#4416）：setup 在事件循环线程上执行，同步重活期间启动页的 IPC
/// 轮询被同一阻塞消耗。
fn startup_setup(app: &mut tauri::App, parts: &SetupParts) {
    // 模式在 `run()` 里就定了（必须早于启动页存在），但那一刻 **log 插件还没装上**：
    // 插件是 Builder 链上 `.plugin(log_plugin)` 之后才生效的，`setup` 是最早的
    // 安全点。这一行是「本次启动按哪种形态跑」在日志里唯一的落点，别删。
    log::info!("[ComfyAPP] launch mode={}", parts.launch_mode);
    if let Err(e) = create_splash_window(app) {
        report_window_setup_failure(app, &e.to_string());
    }
    setup_splash_window(app);

    if parts.self_launch {
        // 残留回收（find_owned_orchestrator + reap_pid，最坏 REAPER_BUDGET(10s)
        // + drain）是同步重活，挪到后台线程（#4416）。编排器在线程里按
        // 「回收残留 → 起自己的」顺序推进，与窗口创建无顺序依赖。
        let handle = app.handle().clone();
        let project_root = parts.project_root.clone();
        std::thread::spawn(move || start_self_orchestration(&handle, &project_root));
    }

    // ── 方向 B：启动页与「应用」窗口分离 ──
    // 装配失败（WebView2 初始化失败等，#4329）与下面 standalone 装配失败同理：
    // Err 不能冒到 Builder::build 的 expect——那是无声崩溃。接住并写状态文件，
    // 壳继续跑着显示失败态（详见 report_window_setup_failure）。
    if let Err(e) = wire_startup_windows(app, parts.expect_slow_first_paint) {
        report_window_setup_failure(app, &e.to_string());
    }

    // standalone 载荷缺失/损坏（ISSUE #4214）：Err 不能冒到 Builder::build 的
    // expect——那是无声崩溃（windows_subsystem 下无控制台、无启动页）。窗口此刻
    // 已创建：把原因与修法写进启动页轮询得到的状态文件，壳继续跑着显示失败态。
    // sidecar 拉起带固定的 grace 睡眠（成功路径 1.5s）与端口重试（4.5s），
    // 同样是启动关键路径上的同步重活 —— 一并挪到后台线程（#4416）。
    #[cfg(not(debug_assertions))]
    {
        let handle = app.handle().clone();
        std::thread::spawn(move || {
            if let Err(e) = setup_standalone_runtime(&handle) {
                report_standalone_setup_failure(&handle, &e.to_string());
            }
        });
    }

    // 托盘是「窗口只在任务栏、用户又切走了」时的兜底唤起入口：创建失败
    // （缺图标资源 / 系统限制）只记 WARN，绝不能让整个应用起不来。
    if let Err(e) = build_tray(app.handle()) {
        log::warn!("[ComfyAPP] tray icon not created: {:?}", e);
    }
}

/// 启动页与「应用」主窗的装配（ISSUE #4214 顺带：`run()` 越过 Rust 函数长度
/// 硬闸，把这一段收成命名步骤）。
///
/// ── 方向 B：启动页与「应用」窗口分离 ──
/// 配置里的 splash 窗口仅显示启动进度；「应用」窗口（label="main"）在此创建
/// 为隐藏窗口，先停在 about:blank，由启动页探测后端就绪后经 navigate_to_app
/// 导航到应用 URL，加载完成后由 create_main_window 里挂的回调交换窗口。
/// 「关闭启动页 = 放弃启动」的处理器与看门狗也在这里挂。
fn wire_startup_windows(
    app: &mut tauri::App,
    expect_slow_first_paint: bool,
) -> Result<(), Box<dyn std::error::Error>> {
    create_main_window(app)?;
    watch_main_first_paint(app.handle().clone(), expect_slow_first_paint);

    install_splash_close_handler(app);
    spawn_splash_watchdog(app);
    Ok(())
}

/// 窗口装配失败的可见出口（#4329，与 `report_standalone_setup_failure` 同族）：
/// 主窗/启动页创建失败（WebView2 初始化失败、窗口配置损坏等）时，Err 不能冒到
/// `Builder::build` 的 expect——那是无声崩溃（`windows_subsystem` 下无控制台）。
/// 接住后把原因与修法写进启动页轮询得到的状态文件（启动页仍在时用户能看到失败态；
/// 启动页也没建成时，至少落了壳日志，不再是「无声 panic」）。
fn report_window_setup_failure(app: &tauri::App, error: &str) {
    log::error!("[ComfyAPP] startup windows setup failed: {error}");
    shell_launch::mark_launch_failed(
        &app.state::<AppState>().project_root(),
        &format!(
            "应用窗口装配失败：{error}\n\
       常见原因是 WebView2 运行时缺失/损坏或窗口配置异常：请安装/修复 WebView2 Runtime \
       （https://developer.microsoft.com/microsoft-edge/webview2/）后重试；\
       详见 log/current/shell/shell.log。"
        ),
    );
}

/// standalone 装配失败的可见出口（ISSUE #4214）：Err 不能冒到 `Builder::build`
/// 的 expect——那是无声崩溃（`windows_subsystem` 下无控制台、无启动页）。窗口
/// 此刻已创建：把原因与修法写进启动页轮询得到的状态文件，壳继续跑着显示失败态。
#[cfg(not(debug_assertions))]
fn report_standalone_setup_failure(app: &tauri::AppHandle, error: &str) {
    log::error!("[ComfyAPP] standalone runtime setup failed: {error}");
    shell_launch::mark_launch_failed(
        &app.state::<AppState>().project_root(),
        &format!(
            "standalone 运行时装配失败：{error}\n\
       请确认安装目录 resources/static/ 下的内嵌服务随包完整分发（重新安装/解压一次），\
       详见 log/current/shell/shell.log。"
        ),
    );
}

/// 双击壳（唯一的启动入口形态）：承担原先 Python 启动器的那一段编排。
///
/// 顺序是契约，抽成一个命名步骤而不是塞在 `setup` 闭包里（Rust 侧同维度阈值
/// 120 行，见规范 §12.13）：
///   1. **先定运行模式**（编排器在 = prebuilt，不在 = standalone）—— 它在
///      `setup_standalone_runtime` 之前定好，否则 standalone 壳不会去拉内嵌 server；
///   2. **再在磁盘上留痕**：「壳已接手」这一时刻必须可查（编排器写第一份
///      run/launch-status.json 之前有 1~2 秒空档，而 release 壳没有控制台，
///      那时启动页与日志面板会**什么都读不到**，ISSUE #784 手验反馈）。
///      写的是 fallback 快照（带启动报告）+ 编排链路日志，编排器一旦写自己的
///      状态就把快照顶掉，因此它不会与权威进度争；
///   3. **回收上一次的残留**：壳被强杀时 job 与进程组都可能落空，遗留的编排器
///      会占着端口 → 表现为双击没反应；
///   4. **最后起编排器**。**不留「命中的就跳过」的捷径**：两个 `app.exe` 同时
///      双击的场景已由 run() 早期的单实例判定拦下（第二个进程不建窗口就退出）。
///
/// `&AppHandle`（#4416 起 setup 闭包把本函数挪进后台线程）：签名从 `&mut App`
/// 收窄到句柄 —— 本函数只经 `start_own_orchestrator` 用到它。
fn start_self_orchestration(app: &tauri::AppHandle, project_root: &str) {
    shell_launch::ensure_launch_mode(project_root);
    const PHASE_NOTE: &str = "壳已接手（双击 app.exe）";
    shell_launch::write_idle_status(
        project_root,
        "shell-prepare",
        "桌面壳已接手启动编排，正在检查这个检出能不能自己起…",
        Some(shell_launch::startup_report_json(project_root, PHASE_NOTE)),
    );
    shell_launch::log_startup_report(project_root, PHASE_NOTE);
    if let Some(pid) = shell_launch::find_owned_orchestrator(project_root) {
        log::warn!("[ComfyAPP] 上一次运行遗留的编排器仍在跑（pid {pid}），先回收它再启动本次编排");
        /* 启动前的残留清理不在退出路径上：给完整的 REAPER_BUDGET。回收必须先于
         * 本次编排（遗留进程占着端口），等待因此是顺序必需的；这里把「要等多久、
         * 在等谁」写进启动页可见的状态（ISSUE #4391）——主线程在等待期间无法
         * 处理启动页的轮询 IPC，至少让用户看到的是解释而不是无解释的冻结。 */
        shell_launch::write_idle_status(
            project_root,
            "shell-prepare",
            "发现上次运行遗留的编排器，正在回收（最多约 10 秒，完成后自动继续）…",
            Some(shell_launch::startup_report_json(project_root, PHASE_NOTE)),
        );
        shell_launch::reap_pid(
            project_root,
            pid,
            std::time::Instant::now() + shell_launch::REAPER_BUDGET,
        );
    }
    start_own_orchestrator(app, project_root);
}

/// 自编排：由壳自己起 dev-launcher.mjs，并把「服务就绪」这一步接到启动页那条
/// 现成的链上（启动页轮询 `get_launch_status` → 就绪后调 `navigate_to_app`）。
///
/// 为什么不等别的启动器：**没有别的启动器了**（Python 启动器已随本 ISSUE 移除）。
/// 旧行为是「直接双击 `target/release/app.exe` 时没人编排，壳加载
/// `tauri.conf.json` 的静态 devUrl（兜底 127.0.0.1:3100），没服务就显示 Edge
/// 错误页」，用户看到的是「双击了，弹了个坏页面」。
///
/// 编排器起不来时**不发导航**：主窗始终停在 `about:blank`，启动页把原因写在面板上
/// （`mark_launch_failed`），日志面板里就是 node 打印的第一现场（`[orchestrator] …`）。
/// 关键是别再犯旧行为那一步——把主窗导航到一个必然连不上的地址，等于把
/// 「还在启动」说成「坏了」。
fn start_own_orchestrator(app: &tauri::AppHandle, project_root: &str) {
    if !shell_launch::can_self_launch(project_root) {
        // 自编排是**唯一**的启动路径：这里起不来就没有第二条路可退。把原因与修法
        // 写到启动页上（原先由 Python 启动器的 msgbox 承担这个出口），别让用户对着
        // 一个停在「正在启动」的窗口猜。
        shell_launch::mark_launch_failed(
            project_root,
            "找不到启动编排器（scripts/dev-launcher.mjs）或依赖未安装。\n\
       请确认 app.exe 位于项目根的 src-tauri/target/release/ 下，并先执行 pnpm install。",
        );
        return;
    }
    match shell_launch::spawn_orchestrator(app, project_root) {
        Ok(()) => {
            log::info!(
                "[ComfyAPP] 壳已自行启动编排器（node scripts/dev-launcher.mjs --mode prebuilt），\
         这份编排器随壳退出一起回收"
            );
            // 编排器已拉起、还没写第一份状态：把快照推进到这一档，启动页于是能说出
            // 「在等谁」，而不是让用户对着「暂时读不到日志」猜。
            shell_launch::write_idle_status(
                project_root,
                "shell-orchestrating",
                "编排器已启动，正在等待本地服务就绪（诊断见「查看日志」）…",
                None,
            );
            shell_launch::log_launch_line(project_root, "info", "编排器已拉起，等待它写第一份状态");
            shell_launch::attach_kill_on_close_job();
        }
        Err(e) => {
            log::warn!("[ComfyAPP] 壳自编排未能启动（{e}）；故障原因见本行之上的日志");
            shell_launch::mark_launch_failed(
                project_root,
                &format!(
          "无法启动本地服务（node scripts/dev-launcher.mjs 未能拉起）：{e}\n\
           请确认已安装 Node.js / pnpm，详见 log/current/launcher/ 与 log/current/shell/shell.log。"
        ),
            );
        }
    }
}

/// 收二次启动的「唤起前台」事件，并把配置里的 splash 窗口收成「刚好装下内容」
/// 的一条后居中。
///
/// 尺寸为什么要收窄（ISSUE #412）：窗口即内容，启动期只在屏幕中央占一小块，
/// 不铺满屏幕留出大片空白；展开日志时由页面调 set_splash_compact(false) 放大。
fn setup_splash_window(app: &mut tauri::App) {
    // 按检出单实例：等待二次启动实例发来的「唤起前台」事件（见 run() 早期
    // 判定与 single_instance 模块注释）。
    single_instance::spawn_focus_waiter(app.handle().clone());

    let Some(splash) = app.get_webview_window("splash") else {
        return;
    };
    /* **只在显示器上限真的收窄了尺寸时才动窗口。**

    * 声明式窗口（tauri.conf.json 的 width/height/center）已经按同一档尺寸建好
    * 并居中过，这里无条件再 `set_size` + `center()` 一次就是**第二次居中** ——
    * 而两次居中的口径不同：配置那条按**客户区**居中，`center()` 用**外框**
    * （resizable 窗口的不可见边框，本机 150% 缩放下一侧 11px）。实测
    * 2560x1600：启动页 t=+0.25s 显示在 (722,602)，setup 执行到这一步时
    * （t=+1.6s）被挪到 (711,595) —— 差值正是边框，用户看到的是「黑框出现
    * 一会儿后自己挪了一下」。同一个坑在页面侧已经修过一次（见 splash.html
    * 的 applyCompact 注释）：**不允许出现第二个人去摆这个窗口**。
    *
    * 尺寸也只有收窄这一种情形需要壳出手；不收窄时连 `set_size` 都不该调
    * （同尺寸的 set_size 仍会走一次窗口重排）。 */
    let requested = SPLASH_WINDOW_SIZE;
    let (width, height) = splash_window_size(app.handle());
    if (width, height) != requested {
        log::info!(
            "[ComfyAPP] splash size clamped to monitor: {:.0}x{:.0} (requested {:.0}x{:.0})",
            width,
            height,
            requested.0,
            requested.1
        );
        let _ = splash.set_size(tauri::LogicalSize::new(width, height));
        let _ = splash.center();
    }
    bring_splash_to_front(&splash);
}

/// 启动页首次出现时把它带到前台。
///
/// 启动页与「应用」窗口是两种不同的语义，不能共用同一套「不抢前台」策略：
///
/// - **应用窗口**：启动要几十秒，用户完全可能切去干别的，加载完成再弹到最前面
///   就是打断（ISSUE #359）。所以它默认只 `show()` + 任务栏闪烁；
/// - **启动页**：它是用户**刚刚双击/点击启动**的直接反馈，此刻不给前台，
///   用户看到的就是「双击了没反应」，启动页被文件资源管理器之类的窗口压住
///   ——「双击后画面在资源管理器之后」正是这么来的（ISSUE #576）。一次启动
///   只抢这一次，且是**显示之后立即**抢，不是几十秒后突然冒出来。
///
/// 用 `set_focus()` 而不是 `always_on_top`：置顶是**持续**语义（窗口会一直压在
/// 别人上面，用户在启动期想切走也切不掉），而这里要的只是「出现的那一刻在前面」。
/// Windows 的前台锁定可能让 `set_focus()` 落空（用户刚在别的窗口上点过），此时
/// 只记日志：ISSUE #3562 起不再为「启动页没拿到前台」请求任务栏闪烁——启动页是
/// `WS_EX_TOOLWINDOW`，闪烁却落在应用主窗的任务栏按钮上，用户读到的是「后台
/// 莫名有个红色提醒」。
fn bring_splash_to_front(splash: &tauri::WebviewWindow) {
    // 声明式窗口（tauri.conf.json 的 windows[0]）默认已可见，但显式 `show()` 一次
    // 更稳：某些窗口状态插件/系统还原会把首次显示推迟，未显示的窗口 set_focus 无意义。
    if !splash.is_visible().unwrap_or(true) {
        let _ = splash.show();
    }
    if let Err(e) = splash.set_focus() {
        log::warn!("[ComfyAPP] splash set_focus failed: {:?}", e);
        return;
    }
    if splash.is_focused().unwrap_or(false) {
        log::info!("[ComfyAPP] splash window brought to front");
    } else {
        log::warn!("[ComfyAPP] splash window shown but foreground not granted");
    }
}

// 为什么 main 窗上必须调 `disable_drag_drop_handler`：不调，应用内拖不进图片 /
// 工作流，而浏览器整窗打开同一个 ComfyUI 地址却是好的（ISSUE #616 的现场）。
//
// 成因：宿主窗口默认挂着 **WebView2 的原生拖放处理器**（wry 的
// `drag_drop_handler_enabled`，默认 true；tauri 的
// `WebviewWindowBuilder::disable_drag_drop_handler` 的官方说明就是
// 「Disables the drag and drop handler. **This is required to use HTML5 drag and
// drop APIs on the frontend on Windows.**」）。它一接手，Chromium 就不再走自己
// 的拖放路径：`dragover` / `drop` **不派发到 DOM**，文件被换成 wry 的回调
// `on_drag_drop` —— 而本应用没有注册它，于是「拖进去一点反应都没有」。
// 页签里的 ComfyUI 完全靠 `drop` 事件的 `dataTransfer.files`，它自己并不知道
// 被壳托管着，所以看起来就是这个功能在应用里坏了（浏览器整窗打开没有这层壳，
// 因此正常——这条对照就是最好的判据）。
//
// 为什么在**宿主**窗口上关：命中测试落在宿主那个 WebView（`main`）上，iframe
// 只是它内部的一块区域，被拖进来的文件由宿主这一层决定交给 DOM 还是交给原生
// 处理器。ComfyUI 自己的独立窗口（`open_comfyui_window` 建的 `comfyui` 窗）
// 不承载 iframe，保留默认。
//
// 为什么可以放心关（本应用的壳侧**不消费**原生拖放）：窗口内没有一处需要原生
// 文件拖入——项目画布与工作流库的拖放都是页内拖元素（自定义 dataTransfer），
// 与文件拖入无关；壳侧也没有注册 `on_drag_drop`，`tauri://drag-drop` 事件
// 无人监听。关掉它是纯收益：DOM 恢复正常拖放语义，同时少一层原生处理器。
// **改回默认值 = 重新引入本缺陷**，门禁把它钉在
// `tests/comfyui-embed-csp.test.ts`（同族还有页签内嵌的 CSP 放行断言）。

/// 把上一次运行记住的几何（尺寸 / 位置 / 最大化）套用到主窗。
///
/// **调用点必须是「窗口本来就要显示」的那一刻**（见 `show_main_window_without_focus`
/// 的首次显示分支），不能在窗口还该隐藏时提前调：插件的 `maximized` 分支是
/// `window.maximize()`，Windows 上这个调用**自带显示语义**，会当场把窗口显示出来
/// —— 实测启动期整屏闪一下。
///
/// 「提前套用、随后马上 hide 回去」这条看似可行的绕法实测**更差**：`maximize()`
/// 自身要跑几百毫秒（要等窗口过程与 WebView2 宿主应答），实测窗口可见 379ms
/// （原缺陷是 95ms）。判据钉在 `window_startup_tests` 里，别把它改回去。
///
/// 为什么不自己存一份几何：窗口几何是用户的偏好，插件已经记着（本机实测 main
/// 记着 maximized + 1920x1200），再存一份就又多了一个事实源（§12.18）。
fn apply_saved_main_window_state(win: &tauri::WebviewWindow) {
    use tauri_plugin_window_state::WindowExt;
    if let Err(e) = win.restore_state(window_state_flags()) {
        log::warn!("[ComfyAPP] restore main window geometry failed: {:?}", e);
    }
    log::info!(
        "[ComfyAPP] main window geometry restored (visible={} maximized={})",
        win.is_visible().unwrap_or(false),
        win.is_maximized().unwrap_or(false)
    );
}

/// 创建隐藏待命的「应用」窗口（label="main"），并挂上「页面加载完成即交换窗口」回调。
///
/// main 停在 about:blank，等启动页探测到后端就绪后经 navigate_to_app 导航；真正
/// 导航到应用 URL 且加载完成（on_page_load Finished）时才显示 main、关闭 splash，
/// 启动页因而会一直显示到应用首屏真正可见（不再出现「启动完成却还要等很久」）。
/// 启动页窗口（#4412 起程序化创建）。
///
/// 为什么不再走 `tauri.conf.json` 的 `app.windows` 声明式创建：框架在 setup
/// 处理里**先**建 config 窗口、**后**跑用户闭包，config 建窗的 Err 直达框架
/// 内部的 `panic!("Failed to setup app")` —— `windows_subsystem` 下无控制台，
/// WebView2 损坏（#4329 现场 HRESULT 0x80070057）时表现为双击后静默死亡，壳的
/// 失败上报链一格都跑不到。程序化创建的 Err 由 setup 闭包接住
/// （`report_window_setup_failure`），走与主窗同一条失败态出口。
///
/// 各项与原声明式配置逐项对齐；尺寸用 [`SPLASH_WINDOW_SIZE`]（不抄第二份，
/// 见 `splash_window_size_matches_the_shell_constant` 那条判据）。
fn create_splash_window(app: &mut tauri::App) -> tauri::Result<()> {
    tauri::WebviewWindowBuilder::new(app, "splash", tauri::WebviewUrl::App("splash.html".into()))
        .title("Comfy APP 启动中")
        .inner_size(SPLASH_WINDOW_SIZE.0, SPLASH_WINDOW_SIZE.1)
        .min_inner_size(480.0, 200.0)
        .center()
        .resizable(true)
        .decorations(false)
        .fullscreen(false)
        // 原配置的 backgroundColor：深色底，避免建窗到首帧之间的白闪。
        .background_color(tauri::window::Color(0x0A, 0x0A, 0x0F, 0xFF))
        .build()?;
    Ok(())
}

fn create_main_window(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    // about:blank 与 default_dev_url 都是静态合法 URL；解析失败在现实中不可达。
    // 仍走 Result 而不是 panic：若运行时解析器行为异常，失败会进入既有的
    // report_window_setup_failure 可见出口，而不是无声崩溃。
    let main_url: tauri::Url = "about:blank"
        .parse()
        .or_else(|_| tauri::Url::parse(&default_dev_url("127.0.0.1")))?;
    let app_handle_for_page = app.handle().clone();
    let _main_win =
        tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::External(main_url))
            .title("Comfy APP")
            .inner_size(1280.0, 800.0)
            .min_inner_size(1024.0, 700.0)
            .center()
            .resizable(true)
            .fullscreen(false)
            // 关闭原生装饰：标题行由前端 ShellTabs / TitleBarTabs 接管，页签直接
            // 显示在标题行（ISSUE #310 / #200），不再额外占用应用内区域。拖拽与
            // 最小化/最大化/关闭由 window-controls-client 调 Tauri window API 补齐，
            // 对应权限见 capabilities/{default,remote}.json。
            .decorations(false)
            .visible(false)
            // 首次显示必须「不激活」：tao 对 focused(false) 的窗口在首次 show() 时走
            // ShowWindow(SW_SHOWNOACTIVATE)（见 tao window_state.rs 的
            // MARKER_DONT_FOCUS），窗口进任务栏但不向前台要焦点——否则交接瞬间
            // show() 自带的激活语义会由 Windows 把前台放行给主窗，「不打断用户」
            // 的策略在启动页关闭那一刻被架空（表现为双击启动完成后窗口弹到最前）。
            // 显式唤起（托盘 / 二次启动 / 启动器判决给前台）仍走 set_focus()，
            // 不受本标记影响。
            .focused(false)
            // 关掉 WebView2 的**原生拖放拦截**：不关，页签里的 ComfyUI 收不到 HTML5
            // 拖放事件，图片/工作流拖进去毫无反应（浏览器整窗打开同一地址却正常）。
            // 判据与查证方式见 `main_window_native_drag_disabled`（函数注释里写全了
            // 「为什么 wry 的默认值是 true」与改回默认值的后果）。
            .disable_drag_drop_handler()
            .on_page_load(move |_win, payload| {
                if payload.event() == tauri::webview::PageLoadEvent::Finished {
                    on_main_page_finished(&app_handle_for_page, payload.url().clone());
                }
            })
            .build()?;
    // 关主窗的语义由设置 `closeKeepTray` 决定（ISSUE #4680）：默认关窗即退出
    //（RunEvent::Exit 里回收进程树）；勾选后关窗只隐藏主窗，应用与 ComfyUI
    // 等后台服务继续运行，托盘图标保留——从托盘「打开主界面」恢复，托盘
    // 菜单「退出」才真正退出。设置在关窗那一刻现读（保存后立即生效）。
    let close_watch = _main_win.clone();
    _main_win.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            let app_handle = close_watch.app_handle().clone();
            let root = app_handle.state::<AppState>().project_root();
            if close_keep_tray_enabled(&root) {
                api.prevent_close();
                let _ = close_watch.hide();
                log::info!(
                    "[ComfyAPP] main window close requested: kept running in tray (closeKeepTray)"
                );
                return;
            }
            // 退出前二次确认（ISSUE #7172，判据钉在这里）：有在跑任务（前端上报
            // 数 > 0）时拦下这次关闭、让前端弹确认框；无任务 / 从未上报不拦，
            // 维持「关窗即退」。拦下只 prevent_close，不 hide（留托盘是
            // closeKeepTray 的语义，不是这里的）。
            if intercept_exit_for_running_tasks(&app_handle, "window-close") {
                api.prevent_close();
            }
        }
    });
    Ok(())
}

/// main 窗口「加载完成」时的交接判定。
///
/// 只在页面**真正**是应用 URL（http/https）时才交换：忽略初始 about:blank /
/// 空 URL / 内部错误页，避免主窗提前显示在黑屏的 about:blank 上。导航失败
/// （连接被拒 / 服务又挂掉）时 WebView2 也会以 http URL 触发 Finished，页面内容
/// 是内嵌的 Edge「无法访问此页面」错误页——历史上它曾被当成「应用加载完成」直接
/// 顶给用户，因此交换前用 TCP 可达性做二次校验：不可达就不交换，交给重导航循环，
/// 保持启动页可见。
/// 内嵌错误页露脸时，把**原生标题栏**还给主窗（ISSUE #4696）。
///
/// 主窗关了原生装饰（`decorations: false`），最小化 / 关闭按钮由前端标题行
/// （TitleBarTabs → window-controls-client）提供。页面加载失败换成 WebView2
/// 内嵌错误页（「无法访问此页面」）时，前端标题行不在了，用户手里就没有任何
/// 可见的关闭出口 —— 只能去任务栏杀进程。此时临时恢复原生装饰：原生标题栏
/// 自带最小化 / 关闭，窗口可正常关（关窗语义仍走 CloseRequested →
/// closeKeepTray 那条路，与前端那颗关闭按钮同一出口）。
fn main_window_geometry_is_degenerate(win: &tauri::WebviewWindow) -> bool {
    let too_small = win
        .inner_size()
        .map(|s| s.width < 800 || s.height < 600)
        .unwrap_or(true);
    let offscreen = win
        .outer_position()
        .map(|p| p.x < -2000 || p.y < -2000 || p.x > 30000 || p.y > 30000)
        .unwrap_or(false);
    too_small || offscreen
}

fn show_native_title_bar_while_offline(win: &tauri::WebviewWindow, why: &str) {
    match win.set_decorations(true) {
        Ok(_) => log::warn!("[ComfyAPP] 已恢复原生标题栏（{why}）：错误页上也有可点的关闭按钮"),
        Err(e) => log::warn!("[ComfyAPP] 恢复原生标题栏失败（{why}）: {e:?}"),
    }
    if main_window_geometry_is_degenerate(win) {
        log::warn!("[ComfyAPP] 错误态主窗几何异常，恢复上次保存的位置 / 尺寸");
        apply_saved_main_window_state(win);
    }
}

/// 应用页面真正加载回来（Finished 且探测可达）→ 把标题行交还前端。
///
/// 与 [`show_native_title_bar_while_offline`] 成对：错误态借出去的原生标题栏
/// 不能常驻，否则应用恢复后会出现「原生条 + 前端标题行」两层。
fn restore_custom_title_bar(win: &tauri::WebviewWindow, why: &str) {
    if let Err(e) = win.set_decorations(false) {
        log::debug!("[ComfyAPP] 交还前端标题行失败（{why}）: {e:?}");
    }
}

fn on_main_page_finished(handle: &tauri::AppHandle, url: tauri::Url) {
    let url_str = url.as_str();
    log::info!("[ComfyAPP] main window Finished: {}", url_str);
    if url_str.is_empty()
        || url_str.starts_with("about:blank")
        || url_str.starts_with("tauri://")
        || url_str.starts_with("https://tauri.localhost")
        || (!url_str.starts_with("http://") && !url_str.starts_with("https://"))
    {
        log::debug!("[ComfyAPP] ignoring initial/non-app page load");
        return;
    }
    // 交接只在启动页还在时发生（ISSUE #3562）：启动完成后应用内的整页导航 /
    // 重载同样会触发 Finished，再走一遍交接就会把已可见的主窗重新激活一次。
    if handle.get_webview_window("splash").is_none() {
        /* 交接完成后的再次加载（用户刷新 / 整页跳转）：页面不可达 = 眼前就是
         * 内嵌错误页 —— 把原生标题栏还回来，错误页上也有可点的关闭按钮
         * （ISSUE #4696）；可达 = 正常页面回来了，把标题行交还前端（若错误态
         * 借过原生标题栏）。探测预算与下面交接那一步同口径（3s）。 */
        if let Some(main) = handle.get_webview_window("main") {
            if url_reachable_bounded(&url, Duration::from_millis(3000)) {
                restore_custom_title_bar(&main, "应用页面已恢复可达");
            } else {
                show_native_title_bar_while_offline(&main, "交接后页面不可达（内嵌错误页）");
                main_window_show_offline_stub(&main);
                spawn_renavigate(handle.clone(), url.clone(), false);
            }
        }
        log::debug!("[ComfyAPP] window handover already done, ignoring page load");
        return;
    }
    log::info!("[ComfyAPP] app page loaded, swapping windows");
    // 用户已在启动期关闭启动页（放弃本次启动）：壳正在退出，别再把主窗显示出来
    // （否则用户关闭后过一会儿窗口又自己冒出来）。
    let abandoned = handle
        .try_state::<AppState>()
        .map(|s| s.is_abandoned())
        .unwrap_or(false);
    if abandoned {
        log::info!("[ComfyAPP] launch abandoned by user, skip window swap");
        return;
    }
    // 主线程（页面加载回调）不做可能无界阻塞的系统调用：解析 + 连接整体移出，
    // 这里只做有上限的等待（ISSUE #4336）。预算 3s：正常回环探测瞬回，最坏
    // 合法情形（两个地址各 1s 连接超时）也覆盖得住；只有 DNS 卡死才会等满，
    // 那时按不可达交给重导航循环（它在后台线程用无界探测继续追）。
    if !url_reachable_bounded(&url, Duration::from_millis(3000)) {
        log::warn!("[ComfyAPP] swap aborted, app url unreachable: {}", url_str);
        // 页面是内嵌错误页时占位会被导航冲掉：再补一次，直到重导航把真页面带回来
        watch_main_first_paint(handle.clone(), true);
        spawn_renavigate(handle.clone(), url, true);
        return;
    }
    // 交接的这一刻就把占位清掉，别让它多压一帧真界面；应用侧在根布局挂载时
    // 还会再清一次（两道都失败时占位最多自存 20s，见 MAIN_LOADING_STUB_JS）。
    if let Some(main) = handle.get_webview_window("main") {
        main_window_clear_loading_stub(&main, "swap");
    }
    // 启动期可能已过了几十秒，用户很可能切到了别的窗口：这里只把应用显示到
    // 任务栏并做闪烁提醒，不把窗口顶到前台（见 show_main_window_without_focus）。
    show_main_window_without_focus(handle, false);
    close_splash_window(handle);
}

/// 启动页关闭 = 放弃本次启动，整个应用直接退出。
///
/// 主窗在 setup 时就已创建（隐藏待命）：只关 splash 会让壳带着一个看不见的主窗
/// 继续活着（任务栏图标挂着、dev server 继续被拉起，还会在服务就绪后把主窗又弹
/// 出来）。因此启动页的关闭请求到达而主窗仍未显示时，标记「已放弃」并退出整个壳
/// 进程——dev server 整棵树随壳一起被回收（编排器就是壳的子进程，见 `shell_launch`），
/// 任务栏不再残留。
/// 正常交接（壳自己关启动页）时主窗已经显示，走不到这条退出路径。
fn install_splash_close_handler(app: &mut tauri::App) {
    let handle_for_splash_close = app.handle().clone();
    if let Some(splash_for_close) = app.get_webview_window("splash") {
        splash_for_close.on_window_event(move |event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                let main_visible = handle_for_splash_close
                    .get_webview_window("main")
                    .map(|m| m.is_visible().unwrap_or(false))
                    .unwrap_or(false);
                if main_visible {
                    return;
                }
                if let Some(state) = handle_for_splash_close.try_state::<AppState>() {
                    state.mark_abandoned();
                }
                log::info!(
          "[ComfyAPP] splash closed while main window hidden, exiting app (launch abandoned)"
        );
                handle_for_splash_close.exit(0);
            }
        });
    }
}

/// 启动页看门狗（仅 custom-protocol 构建）。
///
/// custom-protocol 关闭时（tauri dev），tauri 的 cfg(dev) 开启，窗口相对 URL
/// 解析到 build.devUrl——启动页由 dev server 提供，那是 dev 模式的预期。
/// custom-protocol 开启时（正式壳，cargo build --release --features
/// custom-protocol），启动页加载编译期内嵌资源；页面一旦被任何导航带走
/// （错误页 / 其它地址），页内 JS 全部失效，进度/日志界面无法自愈，只能干等
/// main 加载完成后交换窗口。看门狗每秒检查启动页当前 URL，偏离内嵌资源地址就
/// 导航回去，保证进度界面必然恢复。
#[cfg(feature = "custom-protocol")]
fn spawn_splash_watchdog(app: &mut tauri::App) {
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        // 等启动页创建并拿到基准 URL（= 配置解析出的内嵌资源地址）
        // 100ms × 50 ≈ 5s 预算 —— #2192 起统一走 poll_clock。
        let mut base: Option<tauri::Url> = None;
        let mut base_clock =
            poll_clock::PollClock::new(Duration::from_secs(5), Duration::from_millis(100));
        while !base_clock.expired() {
            base_clock.tick();
            match handle.get_webview_window("splash") {
                None => return, // 启动页已关闭（秒就绪），无需看门狗
                Some(s) => {
                    if let Ok(u) = s.url() {
                        if u.as_str().ends_with("splash.html") {
                            base = Some(u);
                            break;
                        }
                    }
                }
            }
        }
        let Some(splash_url) = base else {
            /* 启动页的 WebView 没起来（现场：WebView2 建窗报 0x80070057 参数错误）：
             * 窗口对象在、但 `url()` 永远是空 / about:blank，页面 JS 从不执行，于是
             * 没人会调 `navigate_to_app`。此时再等下去也没有出口，改走「无启动页」
             * 兜底（等应用端口就绪 → 导航主窗 → 显示主窗）。 */
            log::warn!(
        "[ComfyAPP] splash watchdog: base url not seen in 5s（启动页 WebView 未生效），回退到「无启动页」兜底"
      );
            fallback_without_splash(&handle);
            return;
        };
        log::info!("[ComfyAPP] splash watchdog: base url {}", splash_url);
        // 1s × 300 ≈ 300s —— 漂移看护是常驻形的（窗口活着就要看），预算给满五分钟。
        let mut drift_clock =
            poll_clock::PollClock::new(Duration::from_secs(300), Duration::from_secs(1));
        while !drift_clock.expired() {
            drift_clock.tick();
            let Some(s) = handle.get_webview_window("splash") else {
                return;
            };
            // 判据只有一条：当前 URL 不是内嵌的启动页地址。**必须排除「窗口已不可用」**
            // ——url() 出错（窗口正在销毁）时不能当作「漂移了」再导航回去，否则交接
            // 瞬间的关闭动作会被这条看门狗抢回去。
            match s.url() {
                Ok(cur) if cur == splash_url => {}
                Ok(cur) => {
                    log::warn!(
                        "[ComfyAPP] splash watchdog: url drifted to {}, restoring",
                        cur
                    );
                    if let Err(e) = s.navigate(splash_url.clone()) {
                        log::warn!("[ComfyAPP] splash watchdog: restore failed: {:?}", e);
                    }
                }
                Err(e) => {
                    log::debug!("[ComfyAPP] splash watchdog: url unavailable ({:?})", e);
                }
            }
        }
    });
}

/// custom-protocol 关闭时（tauri dev）不需要看门狗：启动页由 dev server 提供，
/// URL 漂移即预期行为。留同名空实现，使启动编排调用点无需按 feature 分叉。
#[cfg(not(feature = "custom-protocol"))]
fn spawn_splash_watchdog(_app: &mut tauri::App) {}

/// 生产模式（release）启动编排：按启动模式决定是否拉起内嵌 standalone server，
/// 并在启动页资源缺失时走「等应用就绪直接导航」的兜底，避免永久黑屏。
///
/// 模式本身由 `run()` 在建启动页之前写好（`ensure_launch_mode`），本函数只读。
/// 为什么这条链上**必须**有人写它（ISSUE #1216 实测的第六层，与载荷对不对无关）：
/// 它原先只在 `start_self_orchestration` 里调用，而 `self_launch` 的判据含
/// 「项目根推得出来」；真安装目录里既没有 `package.json` 也没有
/// `scripts/dev-launcher.mjs` ⇒ 项目根为空 ⇒ 那条链整段不跑 ⇒ 没人写
/// `COMFYAPP_LAUNCH_MODE` ⇒ 这里读到空串就「跳过 standalone sidecar，使用
/// dev URL」，表现是**装完双击永远停在启动页**。
#[cfg(not(debug_assertions))]
/// `&AppHandle`（#4416 起 setup 闭包把本函数挪进后台线程）：sidecar 拉起与
/// splash 资产检查都经 Manager trait，句柄即可，不再需要 `&mut App`。
fn setup_standalone_runtime(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    // 启动模式的**唯一读取点**就在本函数里（原先由 run() 读一次再传进来，于是
    // 同一个环境变量在两处被解读，改一处判据就会悄悄分叉）。
    let launch_mode = std::env::var("COMFYAPP_LAUNCH_MODE").unwrap_or_default();
    if launch_mode == "standalone" {
        // standalone（检出里没有编排器）：必须启动内嵌 server（缺失时 spawn_sidecar 会报错）。
        // 项目根一并传下去：sidecar 终止时壳要用它落「应用服务结束原因」
        // （ISSUE #1692）。standalone 下项目根可能就是空串（安装目录里没有检出），
        // 那种情况记录写不出去——写侧按静默处理，界面退回「没有原因可讲」。
        spawn_sidecar(
            app,
            &std::env::var("COMFYAPP_PROJECT_ROOT").unwrap_or_default(),
        )?;
    } else {
        // prebuilt：壳直接加载 COMFYAPP_DEV_URL（由 dev-launcher.mjs 起 dev server），
        // 不启动 standalone sidecar。
        log::info!(
            "[ComfyAPP] launch mode={:?}，跳过 standalone sidecar，使用 dev URL",
            launch_mode
        );
    }

    // 启动页资源缺失兜底（详见 navigate_when_ready 注释）：
    // 老版本 app.exe 未嵌入 splash.html，窗口会 404 黑屏且无法自动跳转，
    // 这里检测不到启动页就直接等应用地址就绪后导航，避免永久黑屏。
    let has_splash = app
        .asset_resolver()
        .get("splash.html".to_string())
        .is_some();
    log::info!("[ComfyAPP] splash.html embedded: {}", has_splash);
    if !has_splash {
        log::warn!("[ComfyAPP] splash.html 未嵌入，启动页不可用，走「无启动页」兜底");
        fallback_without_splash(app);
    }
    Ok(())
}

/// 应用运行期事件回调。
///
/// 退出时回收 sidecar 进程树；退出请求时对「窗口只显示到任务栏、用户从未点开过」
/// 的情形补一条日志，便于对照「双击了却没看到界面」的反馈。关窗即退出，不做
/// 「最小化到托盘」。
fn handle_run_event(app: &tauri::AppHandle, event: tauri::RunEvent) {
    match event {
        tauri::RunEvent::Exit => {
            let root = app.state::<AppState>().project_root();
            /* 退出回收的**总预算**（ISSUE #4219）：编排器与 sidecar 两段回收串行，
             * 各自独立预算的叠加会把关窗后的假死拉长到 20s 量级——共享同一个截止
             * 时刻，后一段只拿剩余时间。 */
            let exit_deadline = std::time::Instant::now() + Duration::from_secs(12);
            // 先收自己起的编排器（它下面还挂着 dev server 整棵树），再收 standalone
            // sidecar：前者是 dev/prebuilt 链路的根，后者只在内嵌 server 模式存在。
            if shell_launch::is_owning() {
                log::info!("[ComfyAPP] exiting, reaping the orchestrator started by this shell");
                shell_launch::reap(&root, exit_deadline);
            }
            #[cfg(not(debug_assertions))]
            kill_sidecar(&root, exit_deadline);
        }
        tauri::RunEvent::ExitRequested { code, .. } => {
            /* 壳的退出码是「谁结束了这次启动」在壳侧唯一可靠的出口：prebuilt 链路里
             * dev server 的退出码对三种成因完全一样（见 dev-launcher.mjs 的
             * downstreamExitKind），而壳写下的这一行会随 stderr 进
             * log/current/launcher/dev-launcher-stderr.log，启动器能据此把「壳自己退出」与
             * 「壳被杀」分开。异常码（0 以外的）一律记 warn：正常路径是交接完成后
             * 关主窗（code=None）与「关掉启动页 = 放弃启动」（exit(0)）。 */
            match code {
        Some(c) if c != 0 => log::warn!(
          "[ComfyAPP] exiting with non-zero code {c} (kernel/user forced termination or startup failure)"
        ),
        None => {
          if let Some(state) = app.try_state::<AppState>() {
            if state.take_attention() {
              log::info!(
                "[ComfyAPP] exiting while the window was only shown in the taskbar (never opened by the user)"
              );
            }
            /* 退出时把整段启动的窗口读数落一行（ISSUE #3569）：交接完成后
             * `auto_show_skipped` 还在涨，就说明自动显示链路又被重放了。 */
            let snap = state.window_show_snapshot();
            log::info!(
              "[ComfyAPP] window-show diagnostics at exit: attempts={} auto_show_skipped={} focus_granted={}",
              snap.attempts,
              snap.auto_show_skipped,
              snap.focus_granted
            );
          }
        }
        _ => {}
      }
        }
        _ => {}
    }
}

/// panic hook 摘要形状：必须同时带线程名、位置（有的话）与 payload 文本。
#[cfg(test)]
mod panic_hook_tests {
    use super::*;

    #[test]
    fn summary_includes_location_thread_and_message() {
        let payload: &(dyn std::any::Any + Send) = &"boom";
        let summary = format_panic_summary("main", Some(("src/lib.rs", 42, 7)), payload);
        assert_eq!(summary, "thread 'main' panicked at src/lib.rs:42:7: boom");
    }

    #[test]
    fn summary_handles_owned_string_and_missing_location() {
        let owned = String::from("owned boom");
        let payload: &(dyn std::any::Any + Send) = &owned;
        assert_eq!(
            format_panic_summary("worker", None, payload),
            "thread 'worker' panicked: owned boom"
        );
        let other: &(dyn std::any::Any + Send) = &42_u32;
        assert_eq!(
            format_panic_summary("worker", None, other),
            "thread 'worker' panicked: <non-string panic payload>"
        );
    }

    #[test]
    fn panic_hook_is_installed_at_the_start_of_shell_run() {
        let source = include_str!("lib.rs");
        let run_body = source
            .split("pub fn run()")
            .nth(1)
            .expect("lib.rs 里应有 run()");
        assert!(run_body.contains("install_panic_hook(resolved_root.clone());"));
    }
}

/// 更新回滚启动守卫的接线判据：启动计数必须在 `run()` 早期、`Builder::build`
/// 之前发生，否则建窗前失败永远触发不了回滚。
#[cfg(test)]
mod updater_rollback_wiring_tests {
    fn fn_body(marker: &str) -> String {
        let src = include_str!("lib.rs");
        let start = src
            .find(marker)
            .unwrap_or_else(|| panic!("找不到 {marker}"));
        let rest = &src[start..];
        rest[..rest.find("\n}\n").unwrap()].to_string()
    }

    #[test]
    fn boot_guard_runs_before_builder_build_and_setup_no_longer_counts() {
        let run = fn_body("pub fn run()");
        let single_instance = run
            .find("another_instance_owns_this_checkout()")
            .expect("run() 里应有单实例判定");
        let guard = run
            .find("run_early_boot_guard(&resolved_root)")
            .expect("run() 里应调用早期启动守卫");
        let build = run
            .find("build_shell_app(")
            .expect("run() 里应调用 build_shell_app");
        assert!(
            single_instance < guard && guard < build,
            "启动守卫必须在单实例判定之后、装配 Builder 之前"
        );
        let build_body = fn_body("fn build_shell_app(");
        assert!(
            build_body.contains(".build(tauri::generate_context!())"),
            "Builder::build 应在装配函数里：{build_body}"
        );
        let setup = fn_body("fn startup_setup(");
        assert!(
            !setup.contains("mark_boot_started"),
            "启动计数只能在早期守卫里做一次，setup 不得重复计数：{setup}"
        );
        let guard_body = fn_body("fn run_early_boot_guard(");
        assert!(
            guard_body.contains("BootGuard::RollbackTriggered")
                && guard_body.contains("BootGuard::RollbackFailed")
                && guard_body.contains("mark_launch_failed"),
            "早期守卫必须处理回滚已触发与回滚失败两种出口：{guard_body}"
        );
    }
}

/// `close_keep_tray_enabled` 的读数判据（ISSUE #4680）：只有设置里显式
/// `closeKeepTray: true` 才保留托盘；缺字段 / 坏 JSON / 文件缺失一律回落
/// 「关窗即退出」——一份坏设置不许把「关窗」变成「关不掉」。
#[cfg(test)]
mod close_keep_tray_tests {
    use super::*;

    fn write_settings(tag: &str, body: &str) -> String {
        let dir =
            std::env::temp_dir().join(format!("comfyapp-close-tray-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("data")).unwrap();
        std::fs::write(dir.join("data").join("app-settings.json"), body).unwrap();
        dir.to_string_lossy().to_string()
    }

    #[test]
    fn keep_tray_requires_explicit_true() {
        assert!(close_keep_tray_enabled(&write_settings(
            "true",
            r#"{"closeKeepTray": true}"#
        )));
        assert!(!close_keep_tray_enabled(&write_settings(
            "false",
            r#"{"closeKeepTray": false}"#
        )));
        assert!(!close_keep_tray_enabled(&write_settings(
            "missing-key",
            r#"{"comfyuiPath": "D:/x"}"#
        )));
        assert!(!close_keep_tray_enabled(&write_settings(
            "broken",
            "{ not json"
        )));
        assert!(!close_keep_tray_enabled("Z:/definitely-not-here-4680"));
    }
}

/// 退出前确认状态机（ISSUE #7172）：判据本体与 Tauri 运行时解耦，直接断言三态。
#[cfg(test)]
mod exit_guard_tests {
    use super::*;

    fn issued(decision: ExitPromptDecision) -> (u64, u32) {
        match decision {
            ExitPromptDecision::Issue { seq, running_tasks } => (seq, running_tasks),
            ExitPromptDecision::AllowExit => panic!("期望 Issue，实际 AllowExit"),
            ExitPromptDecision::AlreadyPending => panic!("期望 Issue，实际 AlreadyPending"),
        }
    }

    #[test]
    fn no_running_tasks_allows_exit_without_prompt() {
        let mut guard = ExitGuardState::default();
        assert!(matches!(
            guard.begin_prompt(),
            ExitPromptDecision::AllowExit
        ));
        guard.set_running_tasks(0);
        assert!(matches!(
            guard.begin_prompt(),
            ExitPromptDecision::AllowExit
        ));
    }

    #[test]
    fn running_tasks_issue_once_and_second_exit_request_stays_blocked() {
        let mut guard = ExitGuardState::default();
        guard.set_running_tasks(2);
        assert_eq!(issued(guard.begin_prompt()), (1, 2));
        assert!(matches!(
            guard.begin_prompt(),
            ExitPromptDecision::AlreadyPending
        ));
    }

    #[test]
    fn acknowledged_prompt_is_not_auto_allowed_by_timeout() {
        let mut guard = ExitGuardState::default();
        guard.set_running_tasks(1);
        let (seq, _) = issued(guard.begin_prompt());
        assert!(!guard.acknowledge(seq.wrapping_add(7)), "过期序号不认");
        assert!(guard.acknowledge(seq));
        assert!(!guard.allow_after_ack_timeout(seq));
        // 回声之后挂起仍在：用户还没决定时再点关闭仍要拦下（不重复弹框）。
        assert!(matches!(
            guard.begin_prompt(),
            ExitPromptDecision::AlreadyPending
        ));
    }

    #[test]
    fn unacknowledged_prompt_allows_exit_on_timeout() {
        let mut guard = ExitGuardState::default();
        guard.set_running_tasks(3);
        let (seq, _) = issued(guard.begin_prompt());
        assert!(guard.allow_after_ack_timeout(seq));
        // 超时只放行一次：挂起已清，同一 seq 不会被第二个线程重复消费。
        assert!(!guard.allow_after_ack_timeout(seq));
    }

    #[test]
    fn cancel_clears_pending_and_stale_timeout_is_ignored() {
        let mut guard = ExitGuardState::default();
        guard.set_running_tasks(1);
        let (first, _) = issued(guard.begin_prompt());
        guard.cancel();
        assert!(!guard.allow_after_ack_timeout(first));
        // 取消后再次请求退出：新一轮换新序号，旧超时线程认不出它。
        let (second, _) = issued(guard.begin_prompt());
        assert_ne!(first, second);
        assert!(!guard.allow_after_ack_timeout(first));
        assert!(guard.acknowledge(second));
    }

    #[test]
    fn reporting_zero_tasks_clears_pending_and_stops_blocking() {
        let mut guard = ExitGuardState::default();
        guard.set_running_tasks(2);
        let (seq, _) = issued(guard.begin_prompt());
        guard.set_running_tasks(0);
        assert!(!guard.allow_after_ack_timeout(seq));
        assert!(matches!(
            guard.begin_prompt(),
            ExitPromptDecision::AllowExit
        ));
    }
}

/// 项目根推导的回归测试（ISSUE #784 手验反馈）。
///
/// 这组用例存在的理由：**唯一入口的落位与「项目根在哪儿」差着三层目录**，
/// 而判据一旦退回「只看 exe 同级」，表现不是崩溃而是启动页永远停在 0% + 一句
/// 指向不存在文件的提示 —— 从用户视角看是「双击没反应」，从代码视角看每一行
/// 都「是对的」。因此这里用真实临时目录把**目录层数**钉住：假检出放在
/// `<tmp>/src-tauri/target/release/` 下，与规范 §1 的落位同形。
#[cfg(test)]
mod project_root_tests {
    use super::*;

    /// 造一个「假检出」：含 `package.json` 与 `scripts/dev-launcher.mjs`
    /// （`looks_like_project_root` 认的两个标识）。
    fn make_checkout(dir: &std::path::Path) {
        std::fs::create_dir_all(dir.join("scripts")).unwrap();
        std::fs::write(dir.join("package.json"), "{}").unwrap();
        std::fs::write(dir.join("scripts").join("dev-launcher.mjs"), "").unwrap();
    }

    fn temp_root(tag: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("comfyapp-projroot-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn walks_up_from_the_exe_directory_to_the_checkout_root() {
        // 这一条就是 ISSUE #784 的现场：exe 在 `target/release` 下，
        // 项目根在上溯三级的地方。只看同级 = 永远推不出来。
        let tmp = temp_root("walk");
        let checkout = tmp.join("checkout");
        let release = checkout.join("src-tauri").join("target").join("release");
        std::fs::create_dir_all(&release).unwrap();
        make_checkout(&checkout);

        assert_eq!(
            find_project_root_from(&release),
            Some(checkout.clone()),
            "从 exe 所在目录必须能上溯到检出根"
        );
        // 起点本身就是检出根时应原样返回（standalone 情形：exe 与检出同层）。
        assert_eq!(find_project_root_from(&checkout), Some(checkout.clone()));
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn returns_none_outside_any_checkout() {
        // 反例必须真的返回 None：否则「随便哪个目录都能当项目根」，
        // 编排器路径、日志目录、端口推导全都会指到无关位置。
        let tmp = temp_root("none");
        let stray = tmp.join("somewhere").join("else");
        std::fs::create_dir_all(&stray).unwrap();
        assert_eq!(find_project_root_from(&stray), None);
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn needs_both_marker_files() {
        // 两个标识缺一不可：只有 `scripts/` 的目录（比如某个工具仓库）
        // 不能被当成检出 —— 认错了就会去它那儿找编排器与日志目录。
        let tmp = temp_root("markers");
        let half = tmp.join("half");
        std::fs::create_dir_all(half.join("scripts")).unwrap();
        std::fs::write(half.join("package.json"), "{}").unwrap();
        assert_eq!(
            find_project_root_from(&half),
            None,
            "缺 dev-launcher.mjs 不算检出"
        );

        make_checkout(&half);
        assert_eq!(find_project_root_from(&half), Some(half.clone()));
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn documented_entry_location_resolves_root_and_port() {
        // 端到端复现用户现场：exe 就在规范 §1 的**唯一入口落位**
        // （`<检出>/src-tauri/target/release/`）下。修好前这一步推出的是空串 ——
        // 于是启动页写着「项目根未推导出来」并停在 0%，壳日志与状态文件全无去处。
        let tmp = temp_root("e2e");
        let checkout = tmp.join("comfy-app-t3");
        let release = checkout.join("src-tauri").join("target").join("release");
        std::fs::create_dir_all(&release).unwrap();
        make_checkout(&checkout);

        let found = find_project_root_from(&release).expect("唯一入口的落位必须能推出检出根");
        assert_eq!(found, checkout);

        // 项目根同时也是端口推导的锚点：推不出来时端口会落在与检出无关的值上，
        // dev server 与启动页于是各自等一个不同的端口（「一直卡住」的另一半原因）。
        let port = crate::single_instance::derive_app_port_for_root(&found.to_string_lossy());
        assert!(
            (3200..4000).contains(&port),
            "推导端口必须落在约定区间，实际 {port}"
        );
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn port_matches_node_side_for_same_root() {
        // 与 Node 侧 scripts/app-port.mjs 的 derivePortFromPath 同输入同输出。
        assert_eq!(
            crate::single_instance::derive_app_port_for_root("/x/comfy-app-t3"),
            3723
        );
    }

    #[test]
    fn root_resolution_never_only_looks_at_one_level() {
        // 形态判据（源码级）：`resolve_project_root` 必须经过上溯函数，
        // 而不是回到「只看 `exe.parent()` 一层」的老写法。
        let src = include_str!("lib.rs");
        let body = &src[src.find("fn resolve_project_root()").unwrap()..];
        let body = &body[..body.find("\n}\n").unwrap()];
        assert!(
            body.contains("find_project_root_from"),
            "项目根推导必须逐级上溯：{body}"
        );
        assert!(
            !body.contains("looks_like_project_root(dir)"),
            "不得退回「只查 exe 同级目录」的写法：{body}"
        );
    }

    #[test]
    fn installed_standalone_layout_never_resolves_checkout_root_from_env_or_nesting() {
        let tmp = temp_root("installed");
        let checkout = tmp.join("checkout");
        make_checkout(&checkout);
        // 安装目录甚至嵌在某个检出目录里：也不得把外层检出当项目根。
        let install = checkout.join("portable-install");
        std::fs::create_dir_all(install.join("static")).unwrap();
        std::fs::write(install.join("static").join("server.js"), "").unwrap();
        let exe = install.join("app.exe");

        assert!(crate::single_instance::installed_standalone_layout(
            &install
        ));
        assert_eq!(
            find_project_root_from_env_and_exe(None, Some(&exe)),
            "",
            "安装态不得用 cwd / 上溯检出根当项目根"
        );
        assert_eq!(
            find_project_root_from_env_and_exe(Some(&checkout.to_string_lossy()), Some(&exe)),
            "",
            "安装态也不得被外部注入的检出根劫持"
        );
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn installed_standalone_identity_is_anchored_to_exe_directory() {
        let tmp = temp_root("identity");
        let checkout = tmp.join("checkout");
        make_checkout(&checkout);
        let install_a = tmp.join("install-a");
        let install_b = tmp.join("install-b");
        for dir in [&install_a, &install_b] {
            std::fs::create_dir_all(dir.join("static")).unwrap();
            std::fs::write(dir.join("static").join("server.js"), "").unwrap();
        }
        let exe_a = install_a.join("app.exe");
        let exe_b = install_b.join("app.exe");
        let identity_a = crate::single_instance::identity_root_from_for_tests(None, Some(&exe_a));
        let identity_a_from_checkout = crate::single_instance::identity_root_from_for_tests(
            Some(&checkout.to_string_lossy()),
            Some(&exe_a),
        );
        let identity_b = crate::single_instance::identity_root_from_for_tests(None, Some(&exe_b));
        assert_eq!(identity_a, install_a.to_string_lossy());
        assert_eq!(
            identity_a_from_checkout, identity_a,
            "安装态身份不得被 cwd / 外部检出根改写"
        );
        assert_ne!(identity_a, identity_b, "不同安装目录仍按各自目录隔离");
        let _ = std::fs::remove_dir_all(&tmp);
    }
}

/// standalone 载荷的路径判据回归（ISSUE #1216）。
///
/// 判据只能落在**源码形态**上：这条链的失效形态是「窗口停在启动页」，要一个真安装包 +
/// 一次真双击才看得见，而构建期一片绿。实测的第一版就是这样——壳拼
/// `resource_dir()/binaries/node.exe`，而打包器落的是 `resource_dir()/node.exe`
/// （`installer.nsi` 里那句 `File /a "/oname=node.exe"` 就是一手证据）；`server.js`
/// 同理拼在资源根，而资源实际落在 `resource_dir()/static/`。
/// 下面钉的就是「壳拼的路径 == 打包器实际落的位置」这一条对应关系。
#[cfg(test)]
mod standalone_payload_tests {
    // 这里不 `use super::*`：判据全部按 `include_str!` 的源码文本核对，release 专用的
    // 函数与常量在 debug 构建里被 cfg 掉了，引进来只会得到一条 unused import。

    /// 取 `include_str!("lib.rs")` 里从 `marker` 到下一个顶层 `}` 的源码片段
    /// （与 `window_startup_tests::fn_body` 同一手法，认调用形态而不是裸标识符，
    /// 否则命中自己的注释就成了永远通过）。
    fn fn_body(marker: &str) -> String {
        let src = include_str!("lib.rs");
        let start = src
            .find(marker)
            .unwrap_or_else(|| panic!("找不到 {marker}"));
        let rest = &src[start..];
        rest[..rest.find("\n}\n").unwrap()].to_string()
    }

    /// sidecar 起进程这条路径现在拆成「编排（spawn_sidecar）+ 单次拉起
    /// （spawn_sidecar_attempt）」两段——函数长度硬闸要求的拆分。路径判据要
    /// 对整条路径负责，取两段拼接后的文本（属性落在哪一段都算数）。
    fn sidecar_spawn_path() -> String {
        fn_body("fn spawn_sidecar") + &fn_body("fn spawn_sidecar_attempt")
    }

    #[test]
    fn sidecar_and_payload_root_match_the_bundler_layout() {
        // 落位判据在 `resolve_standalone_payload`（它回答「该不该起、起什么」），起进程与
        // 收尾在 `spawn_sidecar`——两处都要钉：拆函数之后只盯一处，等于给「把路径拼回旧
        // 写法」留了一条不会被发现的缝。
        let resolve = fn_body("fn resolve_standalone_payload");
        let spawn = sidecar_spawn_path();
        assert!(
      resolve.contains("res_dir.join(sidecar_binary_name())"),
      "sidecar 必须取资源根下的 node.exe / node（打包器剥掉三元组后缀、不留 binaries/ 子目录）：{resolve}"
    );
        assert!(
            !resolve.contains(r#".join("binaries")"#) && !spawn.contains(r#".join("binaries")"#),
            "不许回退到 resource_dir()/binaries/<node> 那一拼法——那个位置在真安装目录里不存在"
        );
        assert!(
            resolve.contains(r#"let app_root = res_dir.join("static");"#),
            "载荷根必须锚在 bundle.resources 实际落点 resource_dir()/static：{resolve}"
        );
        assert!(
            resolve.contains("app_root.join(SIDE_REL_SERVER)")
                && resolve.contains("app_root.join(SIDE_REL_RUNTIME_ENTRY)"),
            "两个运行目标的 exists() 判据都要从载荷根拼，且共用那两个相对常量：{resolve}"
        );
        assert!(
      spawn.contains(".args([payload.target_arg])")
        && !spawn.contains("target.to_string_lossy()"),
      "交给 sidecar 的参数只能是解析出的相对形态——绝对路径正是本次实测被 node 解析坏的那种：{spawn}"
    );
        assert!(
      spawn.contains(".current_dir(&payload.app_root)"),
      "cwd 必须是载荷根：Next 的 server 启动即 chdir 到自己所在层，两侧锚点不同会让库与日志落到两个地方：{spawn}"
    );
        // 相对常量本身按**源码文本**核对（不在用例里引用常量：那样 debug 构建会因 `cfg`
        // 掉 release 函数而编不过，`cargo test` 不带 `--release` 就红了）。带盘符或反斜杠的
        // 绝对/verbatim 形态正是本次实测被 node 解析坏的那一种。
        let src = include_str!("lib.rs");
        assert!(
            src.contains(
                r#"const SIDE_REL_RUNTIME_ENTRY: &str = "scripts/standalone-runtime.mjs";"#
            ) && src.contains(r#"const SIDE_REL_SERVER: &str = "server.js";"#),
            "两个运行目标必须是相对载荷根的形态（正斜杠、无盘符）"
        );
        assert!(
            resolve.contains("FellBackToDevUrl") && spawn.contains("FellBackToDevUrl"),
            "「载荷缺失 + 允许回退 dev」这条分支要仍在解析侧与起进程两侧各自可见：{resolve}"
        );
    }

    /// sidecar 这棵树也要有 OS 级硬杀兜底（ISSUE #4165）。
    ///
    /// 判据落在源码形态：「壳被硬杀」要任务管理器收掉 app.exe 才看得见，构建期一片绿。
    /// 此前 §7.6 说的两条兜底里，`KILL_ON_JOB_CLOSE` job 只挂在编排器上——sidecar 这棵
    /// 树没挂，壳被硬杀时内嵌 server 整棵成孤儿（且 standalone 不写会话锚点，下一次
    /// 启动的孤儿回收认不出它）。钉住三件事：spawn_sidecar 起完就挂 job；job 两个旗标
    /// 成对（KILL_ON_JOB_CLOSE 兜硬杀、BREAKAWAY_OK 保保活逃逸）；不启用插件的
    /// process_group（它自建的 job 不带 BREAKAWAY_OK，会拦下保活服务的逃逸）。
    #[test]
    fn sidecar_tree_gets_its_own_kill_on_close_job() {
        let spawn = sidecar_spawn_path();
        assert!(
            spawn.contains("shell_launch::attach_sidecar_kill_on_close_job(sidecar_pid)"),
            "spawn_sidecar 必须在句柄入槽后给 sidecar 挂 KILL_ON_JOB_CLOSE job：{spawn}"
        );
        let launch = include_str!("shell_launch.rs");
        assert!(
            launch.contains("pub fn attach_sidecar_kill_on_close_job"),
            "shell_launch 必须提供 sidecar 版挂 job 入口（与编排器同构）"
        );
        assert!(
            launch.contains("JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK"),
            "job 旗标必须成对：KILL_ON_JOB_CLOSE 兜硬杀，BREAKAWAY_OK 保保活逃逸"
        );
        // 判据看实现不看注释（与 vitest 侧 stripComments 同一取向）：doc 注释里正解释
        // 「为什么不用插件的进程组开关」，不能让注释自己命中这条负控判据。
        let launch_code = launch
            .lines()
            .map(|line| line.split("//").next().unwrap_or(""))
            .collect::<Vec<&str>>()
            .join("\n");
        assert!(
      !launch_code.contains("set_process_group"),
      "sidecar 不得启用插件的进程组开关：插件自建的 job 不带 BREAKAWAY_OK，会拦下保活服务的 CREATE_BREAKAWAY_FROM_JOB"
    );
    }

    /// 「先定模式，再建启动页」这条顺序是桌包能不能**说对情况**的契约。
    ///
    /// 两层理由叠在一起（ISSUE #1216 实测的第六、七层）：
    ///   · 不在这条链上写模式，standalone 分支读到空串就跳过 sidecar —— 装完双击
    ///     永远停在启动页（第六层：真安装布局下项目根为空 → `self_launch` 为假 →
    ///     只有 `start_self_orchestration` 里那次调用的话，没人写过模式）；
    ///   · 写得太晚（原先在 setup 的 release 分支里，排在建窗之后）也一样坏：启动页
    ///     从建窗那一刻起每 250ms 问一次状态，实测那 8 秒里它拿到的是「项目根推不出来
    ///     = 你的检出有问题」，一次健康启动被指控成环境问题。
    /// 判据落在源码顺序上：写点必须早于启动页存在的那一刻。
    #[test]
    fn launch_mode_is_decided_before_the_splash_ever_asks() {
        let src = include_str!("lib.rs");
        let write = src
            .find("shell_launch::ensure_launch_mode(&resolved_root);")
            .expect("run() 里必须在建启动页之前定一次运行模式");
        let splash = src
            .find("setup_splash_window(app);")
            .expect("找不到启动页的创建点");
        let read = src
            .find("if let Err(e) = setup_standalone_runtime(app) {")
            .expect("找不到 standalone 装配的调用点");
        assert!(
      write < splash && splash < read,
      "模式要早于启动页创建，启动页才可能问对；实测顺序：写 {write} / 建窗 {splash} / 读 {read}"
    );
        // 模式判据只有一处（`ensure_launch_mode`）：状态里存的、首帧看护用的，
        // 都从这一次决定的值派生，不许再有第二处自己推。
        let collect = fn_body("fn collect(self_launch: bool, launch_mode: &str)");
        assert!(
      !collect.contains("COMFYAPP_LAUNCH_MODE"),
      "LaunchContext::collect 不得自己再读一次模式（它原先读在写入之前，永远读到空串）：{collect}"
    );
    }

    /// standalone 形态下「没有状态文件」是设计如此，不是环境问题（实测第七层）。
    ///
    /// 判据落在源码形态上：这条链走通之后，启动页仍会每 250ms 问一次状态，
    /// 而**一次健康启动**里问到的每一轮都落在「项目根为空」那一支。旧写法把那一支
    /// 当故障报（WARN + 让用户回检出 / 去跑构建脚本），于是：健康启动的画面上全是
    /// 指错方向的段落，日志里 33 分钟刷了 2MB 同一条 WARN。
    #[test]
    fn standalone_reports_no_status_file_without_the_env_warning() {
        let src = include_str!("lib.rs");
        let status = fn_body("fn get_launch_status");
        let standalone_first = status
            .find("state.is_standalone()")
            .expect("standalone 那一支必须存在：没有状态文件要按形态说明，而不是按故障报");
        let warned = status
            .find("COMFYAPP_PROJECT_ROOT 为空")
            .expect("非 standalone 的项目根推导失败仍要报出来");
        assert!(
            standalone_first < warned,
            "先判形态再报故障，否则 standalone 每轮轮询都会刷一条 WARN：{status}"
        );
        // 启动模式的判据不许在这里出现第二次：形态是建状态时从那次决定里带进来的。
        assert!(
            !status.contains("COMFYAPP_LAUNCH_MODE"),
            "get_launch_status 不得自己再读一次启动模式（判据只有一处）：{status}"
        );

        let manage = src
            .find(".manage(AppState::new(")
            .expect("找不到应用状态的装配点");
        let manage_body = &src[manage..manage + 400];
        assert!(
            manage_body.contains(r#"launch_mode == "standalone""#),
            "standalone 标记必须由那次决定直接带进状态，而不是别处再推一遍：{manage_body}"
        );
    }

    #[test]
    fn conf_declares_the_resources_the_shell_looks_for() {
        // 壳的判据与打包配置是一对：任何一侧单独改动都会把桌包变成「双击没反应」，
        // 而这两处相距很远、改的时候谁也想不到对方。
        let conf: String = include_str!("../tauri.conf.json")
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect();
        assert!(
      conf.contains(r#""resources":["static/"]"#),
      "tauri.conf.json 必须声明 bundle.resources = [\"static/\"]，与 spawn_sidecar 里的载荷根同形"
    );
        assert!(
            conf.contains(r#""externalBin":["binaries/node"]"#),
            "sidecar 的声明处只此一份，判据与 scripts/build-desktop.mjs 的 sidecarFileName 同源"
        );
    }
}

/// 运行期 sidecar 自动重启的判据（退避 / 耗尽终端态 / 可见出口）。
///
/// 判据落在两处：纯函数直接断言取值（退避序列、上限、终端文案与可见读数），
/// 以及源码形态断言（监督线程在首次启动成功后才挂上、`Terminated` 通知监督线程、
/// 终端态同时落盘结束记录 / 写启动页失败态 / 推主窗事件）。
#[cfg(test)]
mod sidecar_restart_tests {
    use super::*;

    fn fn_body(marker: &str) -> String {
        let src = include_str!("lib.rs");
        let start = src
            .find(marker)
            .unwrap_or_else(|| panic!("找不到 {marker}"));
        let rest = &src[start..];
        rest[..rest.find("\n}\n").unwrap()].to_string()
    }

    #[test]
    fn restart_backs_off_exponentially_and_stops_at_the_cap() {
        let steps: Vec<Option<SidecarRestartStep>> = (0..=SIDECAR_RESTART_ATTEMPTS)
            .map(sidecar_restart_step)
            .collect();
        assert_eq!(
            steps[0],
            Some(SidecarRestartStep {
                attempt: 1,
                backoff_ms: 1_000
            })
        );
        assert_eq!(
            steps[1],
            Some(SidecarRestartStep {
                attempt: 2,
                backoff_ms: 2_000
            })
        );
        assert_eq!(
            steps[2],
            Some(SidecarRestartStep {
                attempt: 3,
                backoff_ms: 4_000
            })
        );
        assert_eq!(
            steps[3],
            Some(SidecarRestartStep {
                attempt: 4,
                backoff_ms: 8_000
            })
        );
        assert_eq!(steps[4], None, "到达上限必须返回 None（进入终端态）");
        assert_eq!(
            sidecar_restart_total_backoff_ms(SIDECAR_RESTART_ATTEMPTS),
            15_000
        );
        assert!(
            sidecar_restart_backoff_ms(99) <= SIDECAR_RESTART_BACKOFF_MAX_MS,
            "退避必须封顶"
        );
    }

    #[test]
    fn failure_counter_resets_only_after_stable_uptime() {
        assert_eq!(
            sidecar_restart_failures_after_healthy(4, SIDECAR_RESTART_STABLE_MS - 1),
            4,
            "起来就崩的循环不许清零，否则会无限重拉"
        );
        assert_eq!(
            sidecar_restart_failures_after_healthy(4, SIDECAR_RESTART_STABLE_MS),
            0
        );
    }

    #[test]
    fn terminal_reason_states_the_outage_and_points_to_diagnostics() {
        let reason = sidecar_terminal_reason(Some(137), SIDECAR_RESTART_ATTEMPTS, 15_000);
        for needle in [
            "137",
            "4 次",
            "15 秒",
            "服务已断",
            "run/app-service-exit.json",
            "log/current/shell/shell.log",
        ] {
            assert!(reason.contains(needle), "终端文案缺 {needle}：{reason}");
        }
        let unknown = sidecar_terminal_reason(None, SIDECAR_RESTART_ATTEMPTS, 15_000);
        assert!(unknown.contains("未拿到退出码"), "{unknown}");
    }

    #[test]
    fn restart_status_text_exposes_attempt_and_wait() {
        let status = sidecar_restart_status_text(2, SIDECAR_RESTART_ATTEMPTS, 2_000);
        assert!(status.contains("2/4"), "{status}");
        assert!(status.contains("2.0 秒"), "{status}");
    }

    #[test]
    fn terminated_notifies_the_supervisor_with_its_generation() {
        let src = include_str!("lib.rs");
        let terminated = src
            .split("CommandEvent::Terminated(payload) => {")
            .nth(1)
            .expect("找不到 Terminated 分支");
        let branch = terminated.split("\n                }").next().unwrap_or("");
        assert!(
            branch.contains("write_sidecar_exit_record"),
            "Terminated 仍要落盘结束记录：{branch}"
        );
        assert!(
            branch.contains("SIDECAR_EXIT_TX.lock()")
                && branch.contains(".send((generation, code))"),
            "Terminated 必须把（代次, 退出码）通知监督线程：{branch}"
        );
    }

    #[test]
    fn startup_arms_supervision_only_after_the_grace_passes() {
        let spawn = fn_body("fn spawn_sidecar(");
        let arm = spawn
            .find("arm_sidecar_supervisor")
            .expect("spawn_sidecar 必须在启动成功后挂上监督线程");
        let grace = spawn
            .find("sidecar_died_within(SIDECAR_START_GRACE)")
            .expect("找不到启动 grace 判据");
        assert!(
            grace < arm,
            "监督线程只能在挺过启动 grace 之后挂上（否则启动期换端口重试会与运行期重拉打架）"
        );
        let arm_body = fn_body("fn arm_sidecar_supervisor");
        assert!(arm_body.contains("SIDECAR_EXIT_TX"));
        let sup = fn_body("fn supervise_sidecar");
        assert!(
            sup.contains("restart_sidecar_after_exit")
                && sup.contains("navigate_to_restarted_sidecar"),
            "监督循环必须重拉并在恢复后把主窗带回新地址：{sup}"
        );
        let retry = fn_body("fn restart_sidecar_after_exit");
        assert!(
            retry.contains("sidecar_restart_step"),
            "上限/退避必须由判据给出"
        );
        assert!(
            retry.contains("pick_free_port"),
            "重拉换端口，避开旧树仍占着的端口"
        );
        assert!(
            retry.contains("release_dead_sidecar") && retry.contains("spawn_sidecar_attempt"),
            "重拉经现有单次拉起入口，并先清掉旧句柄/旧 job"
        );
        assert!(
            retry.contains("report_sidecar_restart_exhausted"),
            "耗尽后必须进入终端态出口"
        );
    }

    #[test]
    fn terminal_state_writes_record_marks_splash_and_notifies_ui() {
        let report = fn_body("fn report_sidecar_restart_exhausted");
        assert!(report.contains("write_sidecar_exit_record"), "{report}");
        assert!(report.contains("mark_launch_failed"), "{report}");
        assert!(
            report.contains("app.emit(SIDECAR_RESTART_EXHAUSTED_EVENT"),
            "{report}"
        );
        assert!(report.contains("run/app-service-exit.json"), "{report}");
        assert!(report.contains("log/current/shell/shell.log"), "{report}");
        // 用户可见出口的事件名与前端常量同一字面量（跨语言各写一次，契约靠这条钉住）。
        assert_eq!(
            SIDECAR_RESTART_EXHAUSTED_EVENT,
            "shell:sidecar-restart-exhausted"
        );
    }

    #[test]
    fn shutdown_blocks_supervisor_restarts() {
        let kill = fn_body("fn kill_sidecar");
        assert!(
            kill.contains("SIDECAR_SHUTTING_DOWN.store(true"),
            "kill_sidecar 必须先置位退出标记，避免监督线程把正常关窗当成崩溃重拉：{kill}"
        );
        let wait = fn_body("fn sidecar_wait_unless_shutdown");
        assert!(wait.contains("SIDECAR_SHUTTING_DOWN.load"));
        let retry = fn_body("fn restart_sidecar_after_exit");
        assert!(retry.contains("SIDECAR_SHUTTING_DOWN.load"));
    }
}

/// 启动期窗口行为的回归测试。
///
/// 这两条缺陷的共同点：**判据没法用运行期断言表达**——「启动页有没有被挪
/// 一下」「主窗有没有闪一下」需要一个真实窗口、一块真实显示器与一双眼睛
/// （实测手段见本节各用例的注释：一个 20ms 采样的窗口矩形探针）。因此判据
/// 落在**源码形态**上：把「谁来摆这个窗口」「谁在什么时候套用几何」钉死，
/// 改回旧写法即在 `cargo test` 阶段被拦下。
#[cfg(test)]
mod window_startup_tests {
    use super::*;

    /// 取 `include_str!("lib.rs")` 里从 `marker` 到下一个顶层 `}` 的源码片段
    /// （与 `root_resolution_never_only_looks_at_one_level` 同一手法）。
    fn fn_body(marker: &str) -> String {
        let src = include_str!("lib.rs");
        let start = src
            .find(marker)
            .unwrap_or_else(|| panic!("找不到 {marker}"));
        let rest = &src[start..];
        rest[..rest.find("\n}\n").unwrap()].to_string()
    }

    /// 内嵌错误页上必须有可点的关闭按钮（ISSUE #4696）：主窗是 `decorations: false`，
    /// 关闭按钮原本由前端标题行提供，页面加载失败换成 WebView2 错误页时它就不在了。
    /// 判据钉三条出口：① 错误态把原生标题栏借给主窗（`set_decorations(true)`）；
    /// ② 应用页面恢复可达后必须交还（`set_decorations(false)`），别让原生条常驻；
    /// ③ 安全网强制交换（主窗可能还停在错误页）同样要先借。三处少一处，用户就会
    /// 再撞一次「看得见错误页、找不到关闭按钮」。
    #[test]
    fn error_page_always_leaves_a_visible_close_button() {
        let offline = fn_body("fn show_native_title_bar_while_offline");
        assert!(
            offline.contains("set_decorations(true)"),
            "错误态必须恢复原生标题栏（原生条自带关闭按钮）：{offline}"
        );
        let restore = fn_body("fn restore_custom_title_bar");
        assert!(
            restore.contains("set_decorations(false)"),
            "应用恢复可达后必须交还前端标题行：{restore}"
        );
        let finished = fn_body("fn on_main_page_finished");
        assert!(
            finished.contains("show_native_title_bar_while_offline")
                && finished.contains("restore_custom_title_bar"),
            "交接后的再次加载要按可达性二选一（错误页借原生条 / 恢复后交还）：{finished}"
        );
        let navigate = fn_body("fn navigate_to_app");
        assert!(
            navigate.contains("show_native_title_bar_while_offline"),
            "安全网强制交换前也要借原生标题栏（主窗可能停在错误页）：{navigate}"
        );
    }

    /// 交接后本地服务退出时，不能只把 Edge 错误页顶给用户（ISSUE #6341）。
    ///
    /// 现场读数：活窗曾落到 `158x26` 且位于屏幕外，同时主窗反复 Finished 到
    /// 不可达 URL。判据钉三件事：错误态要修窗口几何、要显示可理解的离线占位、
    /// 要启动不依赖启动页存在的重导航循环。
    #[test]
    fn service_exit_after_handover_keeps_window_usable_and_retries() {
        let offline = fn_body("fn show_native_title_bar_while_offline");
        assert!(
            offline.contains("main_window_geometry_is_degenerate")
                && offline.contains("apply_saved_main_window_state"),
            "错误态主窗几何异常时必须恢复上次保存的位置 / 尺寸：{offline}"
        );

        let finished = fn_body("fn on_main_page_finished");
        assert!(
            finished.contains("main_window_show_offline_stub")
                && finished.contains("spawn_renavigate(handle.clone(), url.clone(), false)"),
            "交接后页面不可达时必须显示离线占位并进入重导航循环：{finished}"
        );

        let stub = fn_body("fn main_window_show_offline_stub");
        assert!(
            stub.contains("MAIN_OFFLINE_STUB_JS"),
            "离线占位必须有独立 JS，不能只复用「Application is loading」：{stub}"
        );

        let renavigate = fn_body("fn spawn_renavigate");
        assert!(
            renavigate.contains("stop_when_splash_gone"),
            "重导航循环必须区分启动期与交接后，交接后不能因 splash 已关而立刻退出：{renavigate}"
        );
    }

    #[test]
    fn splash_is_never_recentered_after_the_config_placed_it() {
        // 现场（2560x1600，150% 缩放）：启动页 t=+0.25s 由声明式窗口显示在 (722,602)，
        // 而 setup 到 t=+1.6s 才执行 —— 那里的 `set_size` + `center()` 是**第二次
        // 居中**：配置那条按客户区算，`center()` 按外框算（一侧 11px 边框），
        // 于是窗口在用户眼前挪到 (711,595)。
        let body = fn_body("fn setup_splash_window");
        let guard = body
            .find("!= requested")
            .expect("尺寸没被显示器收窄时必须整段跳过窗口调整（重新居中 = 肉眼可见地挪一下）");
        // 认**调用形态**（带接收者），不认裸标识符：本函数的注释里就写着 `set_size` /
        // `center()` 这两个词，按裸词找会命中注释、把判据变成永远通过（第一版实测如此）。
        let resize = body.find("splash.set_size(").expect("收窄分支仍要能调尺寸");
        let center = body
            .find("splash.center()")
            .expect("收窄分支仍要能重新居中");
        assert!(resize > guard, "set_size 必须在「收窄了」判断之后：{body}");
        assert!(center > guard, "center() 必须在「收窄了」判断之后：{body}");
    }

    #[test]
    fn main_window_geometry_is_applied_at_the_handover_moment() {
        // 现场：插件在「窗口就绪」时还原几何，其 `maximized` 分支 `window.maximize()`
        // 在 Windows 上会把隐藏窗口显示出来 —— 实测 t=+2.7s 出现一个铺满屏幕的可见
        // 主窗（(-11,-11,2582,1550)），95ms 后被建窗流程重新隐藏。
        let plugin = fn_body("fn build_window_state_plugin");
        assert!(
            plugin.contains("skip_initial_state(\"main\")"),
            "插件不得在窗口就绪时还原 main 的几何（maximize() 会把隐藏窗口显示出来）：{plugin}"
        );

        let show = fn_body("fn show_main_window_without_focus");
        assert!(
            show.contains("if first_show {")
                && show.contains("apply_saved_main_window_state(&win)"),
            "套用几何必须发生在「首次显示」这一刻：{show}"
        );

        // 「提前套用 + 随后 hide 回去」这条绕法实测更差（maximize() 自身要跑几百
        // 毫秒，窗口可见 379ms > 原缺陷的 95ms），不许再改回去。
        let apply = fn_body("fn apply_saved_main_window_state");
        assert!(
            apply.contains("restore_state"),
            "套用几何必须经窗口状态插件（不许自己再存一份几何）：{apply}"
        );
        assert!(
            !apply.contains(".hide()"),
            "不许用「先显示再藏回去」绕：maximize() 的显示窗口期实测 379ms，比原缺陷更久：{apply}"
        );
    }

    #[test]
    fn splash_window_size_matches_the_shell_constant() {
        // splash 改为程序化创建（#4412）后，尺寸的钉子从 tauri.conf.json 挪到建窗
        // 代码：SPLASH_WINDOW_SIZE 是「显示器上限把尺寸收窄了才动窗口」的判断基准
        // （见 setup_splash_window），建窗尺寸与它分叉，正常屏幕上就会退化成
        // 「每次启动都白走一次调整」（= 挪一下）。
        let create = fn_body("fn create_splash_window");
        assert!(
            create.contains(".inner_size(SPLASH_WINDOW_SIZE.0, SPLASH_WINDOW_SIZE.1)"),
            "启动页建窗必须直接用 SPLASH_WINDOW_SIZE，不许再抄第二份尺寸常量：{create}"
        );
        assert!(
            create.contains(r#"WebviewUrl::App("splash.html".into())"#),
            "启动页 URL 必须是内嵌资源 splash.html（与原声明式配置同语义）：{create}"
        );

        // 声明式窗口（app.windows）必须为空：config 建窗失败直达框架内部
        // panic（无声崩溃），壳的失败上报链接不住它 —— splash 不得改回去（#4412）。
        let conf: String = include_str!("../tauri.conf.json")
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect();
        assert!(
            !conf.contains(r#""label":"splash""#),
            "splash 不得再走声明式建窗（config 建窗失败 = 框架 panic，#4412）：{conf}"
        );
    }

    #[test]
    fn unavailable_splash_falls_back_to_navigate_when_ready() {
        // 现场（2026-09-23）：WebView2 建启动页的 webview 失败（HRESULT
        // 0x80070057「参数错误」），资源在（`has_splash == true`）但页面 JS 从不执行
        // → 没人调 `navigate_to_app` → 主窗停在 `about:blank`（隐藏态没有任务栏图标，
        // 从托盘唤起看到的就是白屏）。「资源存在性」这条判据看不见这种形态，因此
        // 「启动页跑不起来」必须与「启动页不存在」走同一条兜底。
        let watchdog = fn_body("fn spawn_splash_watchdog");
        assert!(
            watchdog.contains("base url not seen in 5s")
                && watchdog.contains("fallback_without_splash"),
            "启动页 WebView 没起来时必须走「无启动页」兜底，而不是打一条日志就返回：{watchdog}"
        );

        let setup = fn_body("fn setup_standalone_runtime");
        assert!(
            setup.contains("fallback_without_splash"),
            "「资源缺失」与「WebView 没起来」必须共用同一条兜底：{setup}"
        );

        let fallback = fn_body("fn fallback_without_splash");
        assert!(
      fallback.contains("navigate_when_ready") && fallback.contains("app_url"),
      "兜底必须落到 navigate_when_ready（等应用就绪 → 导航主窗 → 显示主窗），并取到应用地址：{fallback}"
    );
    }

    /// 看护循环里每一条「本轮不判定」的路径都不可能跳过睡眠。
    ///
    /// 现场（standalone 实测）：日志在启动后 2 秒就出现「main first paint watch
    /// timed out (120s), splash kept」——那句「120s」是假的，480 次探测在微秒内
    /// 烧完了。根因是「主窗 URL 还不是应用地址」那一支 `continue` 跳过了循环底部
    /// 的 `sleep`，而启动期的前几十秒**恰恰**都是这一支：看护在它最该在场的
    /// 时刻已经下班，占位再没机会贴上去。
    ///
    /// #2192 把 sleep 收进 [`crate::poll_clock::PollClock::tick`] 并固定在**每拍
    /// 最前**：`continue` 从结构上不可能再跳过它。这条测试钉住新不变量的三半：
    /// ① 看护用的是统一拍（`tick()`）；② 拍在「URL 还不是应用地址」那一支
    /// **之前**；③ 那一支里没有再塞一颗裸 `sleep`（半吊子回潮的形状）。
    #[test]
    fn first_paint_watch_never_spins_without_sleeping() {
        let watch = fn_body("fn watch_main_first_paint");
        let tick = watch
            .find("clock.tick();")
            .expect("看护循环没有用统一拍（poll_clock::PollClock::tick）");
        let at = watch
            .find("!is_app_url(&url)")
            .expect("找不到「URL 还不是应用地址」那一支");
        assert!(
            tick < at,
            "拍（tick）必须在这一支之前 —— continue 跳过它的事故就是从这里回来的：{watch}"
        );
        let rest = &watch[at..];
        let branch = &rest[..rest
            .find("continue;")
            .expect("这一支的结尾是 continue，判据没命中时要跳过本轮")];
        assert!(
            !branch.contains("std::thread::sleep("),
            "这一支不许再塞裸 sleep（统一拍之后它是冗余，且是回潮的形状）：{branch}"
        );
    }

    /// 启动完成后抢不抢前台，只看一条：**用户在启动期有没有手动让出前台**。
    ///
    /// 现场（用户反馈）：只判「双击入口还在不在前台」那套判据，把「用户一直守在
    /// 启动页前面等」也算进「可能已切走」，于是加载完成一律只把窗口丢进任务栏——
    /// 用户看到的是「点了启动，窗口自己在后台待着」。反过来，他在这几十秒里切去
    /// 别的窗口（**手动让出前台**）才是「别打断他」那一档。
    ///
    /// 判据必须是「**本壳的窗口**有没有握着前台」，而且**早于任何窗口动作采样**：
    /// `show()` 之后 Windows 会把刚冒出来的主窗当成「新窗口」放行前台，那时再问
    /// 就分不清「用户还在等」与「系统自己给的」——ISSUE #359 的复核进程踩的正是
    /// 这一点。
    #[test]
    fn foreground_is_granted_unless_the_user_yielded_it() {
        let show = fn_body("fn show_main_window_without_focus");
        assert!(
            show.contains("let activate = request_focus || configured || !user_yielded;"),
            "缺「用户没让出前台就给前台」这一条：{show}"
        );
        assert!(
            show.contains("let user_yielded = !shell_owns_foreground(app);"),
            "「用户让出前台」必须由本壳窗口的前台归属回答：{show}"
        );
        let sampled = show.find("let user_yielded").expect("采样点不见了");
        let shown = show.find("win.show()").expect("show() 不见了");
        assert!(
            sampled < shown,
            "前台归属必须在显示之前采样（show() 之后系统自己会放行前台）：{show}"
        );

        let owns = fn_body("fn shell_owns_foreground");
        assert!(
            owns.contains("webview_windows()") && owns.contains("is_focused()"),
            "前台归属按本壳窗口的 focused 判，不看进程名 / 句柄：{owns}"
        );
    }

    /// ISSUE #3562 的三个现象（后台红色闪烁 / 反复抢前台 / 点图标发卡）同源：
    /// 「显示窗口」被重复执行，且任务栏闪烁只请求、从不停止。Win32 前台在 CI 里
    /// 取不到，这里按源码形态钉住四条不变量。
    #[test]
    fn window_show_is_idempotent_and_never_restarts_taskbar_flashing() {
        let show = fn_body("fn show_main_window_without_focus");

        // ① 自动路径只交接一次：窗口显示过之后再被调用必须早退。
        assert!(
            show.contains("if already_shown && !request_focus {"),
            "自动显示路径必须一次性（页面导航 / 安全网重放会把窗口又顶到前面）：{show}"
        );
        // ② 已可见的窗口不再发窗口动作：SW_SHOW 对可见窗口同样带激活语义。
        assert!(
            show.contains("} else if !visible {"),
            "只对隐藏窗口发 show 动作：{show}"
        );
        // ③ 不再请求闪烁，改为焦点到位时 FLASHW_STOP 收掉残留。
        assert!(
            !show.contains("UserAttentionType::Informational"),
            "主窗不许再请求任务栏闪烁（#3562）：{show}"
        );
        assert!(
            show.contains("request_user_attention(None)"),
            "窗口到前台时必须主动停掉闪烁：{show}"
        );
        // ④ 前台请求只有一处，且前台归属仍早于任何窗口动作采样。
        assert_eq!(
            show.matches("win.set_focus()").count(),
            1,
            "前台请求只允许一处：{show}"
        );
        let sampled = show.find("let user_yielded").expect("采样点不见了");
        let shown = show.find("win.show()").expect("窗口显示动作不见了");
        assert!(sampled < shown, "前台归属必须早于窗口动作采样：{show}");

        let splash = fn_body("fn bring_splash_to_front");
        assert!(
            !splash.contains("UserAttentionType::Informational"),
            "启动页拿不到前台时不许闪任务栏：{splash}"
        );
    }

    /// 启动前台标记是进程级持久值，前端组件却会反复挂载：答复必须一次性。
    #[test]
    fn startup_foreground_is_consumed_only_once() {
        let state = AppState::new(String::new(), String::new(), true, false);
        assert!(state.take_startup_activation());
        assert!(!state.take_startup_activation());
        assert!(!state.take_startup_activation());
        let background = AppState::new(String::new(), String::new(), false, false);
        assert!(!background.take_startup_activation());
    }

    /// 运行期读数是「交接完成后有没有被重放」唯一的机器读信号（ISSUE #3569）。
    /// 计数与快照在这里测；「早退分支确实记了一次」由源码形态钉住 —— Win32
    /// 窗口在单测里造不出来，而形态回退正是这一层最可能发生的回退方式。
    #[test]
    fn window_show_replays_are_counted_for_diagnostics() {
        let state = AppState::new(String::new(), String::new(), false, false);
        assert_eq!(state.note_show_attempt(), 1);
        assert_eq!(state.note_show_attempt(), 2);
        assert_eq!(state.note_auto_show_skipped(), 1);
        assert_eq!(state.note_focus_granted(), 1);
        let snap = state.window_show_snapshot();
        assert_eq!(snap.attempts, 2);
        assert_eq!(snap.auto_show_skipped, 1);
        assert_eq!(snap.focus_granted, 1);
        assert_eq!(state.window_show_snapshot().auto_show_skipped, 1);

        let show = fn_body("fn show_main_window_without_focus");
        assert!(
            show.contains("note_show_attempt()"),
            "每次进入显示链路都要记一次：{show}"
        );
        assert!(
            show.contains("note_auto_show_skipped()"),
            "自动交接早退必须记一次 skipped（重放的唯一机器读信号）：{show}"
        );
        assert!(
            show.contains("note_focus_granted()"),
            "前台真正到手要记一次：{show}"
        );
    }
}

#[cfg(test)]
mod log_filter_tests {
    use super::*;

    fn temp_log(name: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("comfyapp-log-filter-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir.join("test.log")
    }

    #[test]
    fn tail_since_marker_returns_only_lines_after_last_marker() {
        let path = temp_log("since-marker");
        std::fs::write(
            &path,
            "[2026-09-22 11:00:00.000] [INFO] 旧的日志\n\
       === 启动会话开始（shell_pid: 1）===\n\
       [2026-09-22 11:01:00.000] [INFO] 上一次启动\n\
       === 启动会话开始（shell_pid: 2）===\n\
       [2026-09-23 04:15:00.000] [INFO] 本次启动\n",
        )
        .unwrap();

        let tail = tail_log_file_since_marker(&path, "=== 启动会话开始", 1024, 10).unwrap();
        assert!(!tail.contains("旧的日志"), "不应包含最旧启动的日志：{tail}");
        assert!(
            !tail.contains("上一次启动"),
            "不应包含上一次启动的日志：{tail}"
        );
        assert!(tail.contains("本次启动"), "必须包含本次启动的日志：{tail}");
    }

    #[test]
    fn tail_since_marker_falls_back_to_plain_tail_when_no_marker() {
        let path = temp_log("no-marker");
        std::fs::write(
            &path,
            "[2026-09-22 11:00:00.000] [INFO] 第一行\n\
       [2026-09-22 11:01:00.000] [INFO] 第二行\n",
        )
        .unwrap();

        let tail = tail_log_file_since_marker(&path, "=== 启动会话开始", 1024, 1).unwrap();
        assert!(!tail.contains("第一行"), "无标记时应退回尾部截断：{tail}");
        assert!(tail.contains("第二行"), "应保留最尾部的行：{tail}");
    }

    #[test]
    fn tail_since_marker_handles_empty_file() {
        let path = temp_log("empty");
        std::fs::write(&path, "").unwrap();
        let tail = tail_log_file_since_marker(&path, "=== 启动会话开始", 1024, 10).unwrap();
        assert!(tail.is_empty());
    }

    #[test]
    fn tail_since_marker_multibyte_truncation_does_not_panic() {
        // 中文（3 字节/字）把字节截断点顶进多字节字符中间时，切片必须回退到
        // 字符边界而不是 panic（ISSUE #4212：启动页每 800ms 轮询这条命令）。
        let path = temp_log("multibyte-truncation");
        let content = "中文日志行，包含多字节字符。\n".repeat(120);
        std::fs::write(&path, &content).unwrap();
        let tail = tail_log_file_since_marker(&path, "=== 启动会话开始", 64, 200);
        assert!(tail.is_some());
        let tail = tail.unwrap();
        assert!(tail.contains("中文日志行") || tail.is_empty());
    }

    #[test]
    fn tail_since_marker_reads_only_tail_window() {
        // 尾读模式：会话标记在尾部窗口之前时，结果应与「取尾部」一致，
        // 且不得把窗口外的旧会话内容带回来（ISSUE #4212）。
        let path = temp_log("tail-window");
        let old = "旧会话日志行 很长的中文内容用来撑爆尾部窗口。\n".repeat(40);
        let new = "新会话日志行 另一段中文内容同样很长。\n".repeat(40);
        std::fs::write(&path, format!("=== 启动会话开始 ===\n{old}{new}")).unwrap();
        let tail = tail_log_file_since_marker(&path, "=== 启动会话开始", 256, 200).unwrap();
        assert!(tail.contains("新会话日志行"), "应包含新会话内容：{tail}");
        assert!(!tail.contains("旧会话日志行"), "不得带回旧会话内容：{tail}");
    }

    #[test]
    fn tcp_probe_judges_bound_and_closed_ports() {
        // 监听中的端口可达；已释放的端口立即拒连（ISSUE #4213：探测带 1s 超时，
        // 不再有无超时 connect 冻结主线程的形态）。
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let bound_port = listener.local_addr().unwrap().port();
        assert!(tcp_probe("127.0.0.1", bound_port));

        let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let closed_port = closed.local_addr().unwrap().port();
        drop(closed);
        assert!(!tcp_probe("127.0.0.1", closed_port));
    }

    #[test]
    fn tcp_probe_reaches_ipv4_service_via_localhost() {
        // ISSUE #4328 回归：dev server 只绑 127.0.0.1，而 `localhost` 常把 ::1
        // 排在解析结果首位 —— 探测必须逐个尝试全部地址，只试第一个会把「服务在
        // IPv4 上好好的」判成不可达，交换窗口被错误中止、启动页永远停在
        // 「服务已就绪」。
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let bound_port = listener.local_addr().unwrap().port();
        assert!(
            tcp_probe("localhost", bound_port),
            "只绑 127.0.0.1 的服务必须能经 localhost 探测到（试全部解析地址）"
        );
    }

    #[test]
    fn tcp_probe_bounded_answers_like_tcp_probe_within_budget() {
        // 有界形态与直接探测**同判**（ISSUE #4336）：监听中的端口可达、已释放的
        // 端口拒连即败。预算给足（2s）——正常回环探测（解析命中 hosts + 立即
        // 连通/拒连）远用不满；「到点放手」由 recv_timeout 的上界保证，不是靠
        // 探测自身守时。
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let bound_port = listener.local_addr().unwrap().port();
        assert!(tcp_probe_bounded(
            "127.0.0.1",
            bound_port,
            Duration::from_secs(2)
        ));

        let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let closed_port = closed.local_addr().unwrap().port();
        drop(closed);
        assert!(!tcp_probe_bounded(
            "127.0.0.1",
            closed_port,
            Duration::from_secs(2)
        ));
    }

    #[test]
    fn navigate_stalled_is_injected_only_when_set() {
        // 注入是纯函数：置位时加字段、不改动编排器的既有值；未置位时原样返回。
        let status = r#"{"phase":"dev-server-ready","progress":1,"ready":true}"#;
        let untouched = inject_navigate_stalled(status, false);
        assert_eq!(untouched, status);

        let injected = inject_navigate_stalled(status, true);
        let value: serde_json::Value = serde_json::from_str(&injected).unwrap();
        assert_eq!(value["navigateStalled"], serde_json::Value::Bool(true));
        assert_eq!(value["phase"], "dev-server-ready");
        assert_eq!(value["ready"], serde_json::Value::Bool(true));

        // 非 JSON（不应发生）原样返回，不吞原始状态。
        assert_eq!(inject_navigate_stalled("not-json", true), "not-json");
    }
}

/// 启动页面板「一份日志 = 一屏」的段落契约（ISSUE #6084）。
///
/// 面板加了切换按钮（全部 + 每份单独一屏）之后，**段头是不是机器读得出来**就成了
/// 界面能不能切对的前提：页面不解析文案、只按 `[#id]` 认段，壳这边少写一个 id、
/// 或两段的 id 撞了，界面上就是「点了按钮显示的却是另一份」。这里把三件事钉住：
/// 段清单里的 id 唯一且稳定、段头能被页面的解析规则认出来、按 id 取段只取那一段。
#[cfg(test)]
mod launch_log_section_tests {
    use super::*;

    /// 造一个「假检出」：日志目录按 `shell_launch` 的真实布局落，段落才取得出来。
    fn make_checkout(tag: &str, files: &[(&str, &str)]) -> std::path::PathBuf {
        let root =
            std::env::temp_dir().join(format!("comfyapp-log-section-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let launcher = shell_launch::launcher_dir(root.to_string_lossy().as_ref());
        std::fs::create_dir_all(&launcher).unwrap();
        for (name, body) in files {
            std::fs::write(launcher.join(name), body).unwrap();
        }
        root
    }

    #[test]
    fn section_header_carries_id_that_the_page_can_parse() {
        let section = LaunchLogSection {
            id: "shell",
            title: "壳日志（log/current/shell/shell.log）".to_string(),
            body: "2026-01-01 [INFO] 一行".to_string(),
        };
        let text = render_launch_log_section(&section);
        let header = text.lines().next().unwrap();
        assert_eq!(section_id_of(header), Some("shell"));
        // 旧面板的段头形状（`─ … ─`）保留：级别着色与人的阅读习惯都靠它。
        assert!(header.starts_with('─') && header.ends_with('─'));
        assert!(text.ends_with("2026-01-01 [INFO] 一行"));
    }

    #[test]
    fn section_ids_are_unique_and_stable() {
        // 五份日志同时存在时，id 必须是五个互不相同、且与本仓约定一致的名字。
        let root = make_checkout(
            "all",
            &[
                ("dev-launcher.log", "[2026-01-01] [INFO] 编排一行\n"),
                ("dev-launcher-stderr.log", "stderr 一行\n"),
                ("shell-launch.log", "shell-launch 一行\n"),
            ],
        );
        let ids: Vec<&str> = launch_log_sections(root.to_string_lossy().as_ref())
            .iter()
            .map(|s| s.id)
            .collect();
        // 编排 / 错误输出 / 壳侧编排链路这三份必然出现；壳日志与 Next 输出
        // 按平台与运行形态各自可能缺席（dev 模式不产生 shell.log）。
        assert!(ids.contains(&"launcher"));
        assert!(ids.contains(&"launcher-stderr"));
        assert!(ids.contains(&"shell-launch"));
        let mut sorted = ids.clone();
        sorted.sort_unstable();
        sorted.dedup();
        assert_eq!(sorted.len(), ids.len(), "段 id 撞了：{ids:?}");
        // 顺序即显示顺序：编排日志在最前、壳侧编排链路在最后（信息密度最高）。
        assert_eq!(ids.first().copied(), Some("launcher"));
        assert_eq!(ids.last().copied(), Some("shell-launch"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn every_section_header_is_parseable() {
        let root = make_checkout(
            "parse",
            &[
                ("dev-launcher.log", "[2026-01-01] [INFO] 编排一行\n"),
                ("shell-launch.log", "shell-launch 一行\n"),
            ],
        );
        let sections = launch_log_sections(root.to_string_lossy().as_ref());
        assert!(!sections.is_empty(), "假检出里至少有一份日志");
        for section in &sections {
            let text = render_launch_log_section(section);
            assert_eq!(
                section_id_of(text.lines().next().unwrap()),
                Some(section.id)
            );
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn section_id_of_rejects_non_headers() {
        // 不是段头、或没有 id 的行一律 None（正文里带方括号不该切段）。
        assert_eq!(section_id_of("[2026-01-01] [INFO] 一行 #tag"), None);
        assert_eq!(section_id_of("─ 标题 [#] ─"), None);
        assert_eq!(section_id_of("普通正文 [#shell]"), None);
        // 段头后面还有收尾的 `─`：这一形状要被认出来（页面按它长按钮）。
        assert_eq!(section_id_of("─ 标题 [#shell] ─"), Some("shell"));
        assert_eq!(section_id_of("   ─ 标题 [#shell] ─"), Some("shell"));
    }

    #[test]
    fn collect_keeps_every_section_apart() {
        let root = make_checkout(
            "collect",
            &[
                ("dev-launcher.log", "[2026-01-01] [INFO] 编排第一行\n"),
                ("shell-launch.log", "壳侧链路第一行\n"),
            ],
        );
        let text = collect_launch_log(root.to_string_lossy().as_ref());
        // 两段都在，且各自带着自己的段头（切换按钮数得出来的份数 = 这里的段数）。
        assert!(text.contains("[#launcher]"));
        assert!(text.contains("[#shell-launch]"));
        assert!(text.contains("编排第一行"));
        assert!(text.contains("壳侧链路第一行"));
        let _ = std::fs::remove_dir_all(&root);
    }
}

#[cfg(test)]
mod remote_capability_tests {
    use super::*;

    #[test]
    fn exact_origin_pattern_keeps_runtime_port_and_drops_path() {
        assert_eq!(
            remote_capability_url("http://127.0.0.1:43851/workspace?tab=studio#x").unwrap(),
            "http://127.0.0.1:43851/"
        );
        assert_eq!(
            remote_capability_url("http://localhost:3100/").unwrap(),
            "http://localhost:3100/"
        );
        assert!(
            !remote_capability_url("http://127.0.0.1:43851/workspace")
                .unwrap()
                .contains('*'),
            "运行期 origin 模式不得含通配符"
        );
    }

    #[test]
    fn template_is_inert_until_runtime_origin_is_injected() {
        let template: serde_json::Value = serde_json::from_str(REMOTE_CAPABILITY_TEMPLATE).unwrap();
        assert_eq!(template["local"], serde_json::json!(false));
        assert_eq!(template["remote"]["urls"], serde_json::json!([]));
        let generated: serde_json::Value = serde_json::from_str(
            &remote_capability_json(
                REMOTE_CAPABILITY_TEMPLATE,
                "http://127.0.0.1:43851/workspace",
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(generated["local"], serde_json::json!(false));
        assert_eq!(
            generated["remote"]["urls"],
            serde_json::json!(["http://127.0.0.1:43851/"])
        );
        let permissions = generated["permissions"].as_array().unwrap();
        assert!(permissions.contains(&serde_json::json!("updater:allow-check")));
        assert!(permissions.contains(&serde_json::json!("updater:allow-download-and-install")));
        assert!(permissions.contains(&serde_json::json!("process:allow-restart")));
        assert!(!permissions.contains(&serde_json::json!("updater:default")));
        assert!(!permissions.contains(&serde_json::json!("process:default")));
    }

    #[test]
    fn rejects_non_http_and_wildcard_urls() {
        assert!(remote_capability_url("file:///tmp/index.html").is_err());
        assert!(remote_capability_url("http://127.0.0.1:*/").is_err());
        assert!(remote_capability_url("not-a-url").is_err());
    }

    #[test]
    fn remote_capability_url_rejects_non_loopback_host() {
        let err = remote_capability_url("https://example.com:3000/").unwrap_err();
        assert!(err.contains("回环地址"));
        assert!(remote_capability_url("http://192.168.1.2:3000/").is_err());
        assert!(remote_capability_url("http://0.0.0.0:3000/").is_err());
    }

    #[test]
    fn allowed_comfyui_url_allows_loopback_and_rejects_others() {
        assert!(allowed_comfyui_url("http://127.0.0.1:8188/").is_ok());
        assert!(allowed_comfyui_url("http://localhost:8188/?a=1").is_ok());
        assert!(allowed_comfyui_url("http://[::1]:8188/").is_ok());

        let err = allowed_comfyui_url("https://evil.example/").unwrap_err();
        assert_eq!(err.code, shell_error::CODE_INVALID_URL);
        assert!(err.message.contains("回环地址"));
        assert!(allowed_comfyui_url("file:///tmp/index.html").is_err());
    }

    #[test]
    fn every_main_window_navigation_registers_the_exact_runtime_origin() {
        let src = include_str!("lib.rs");
        for marker in [
            "fn navigate_to_app",
            "fn spawn_renavigate",
            "fn navigate_when_ready",
        ] {
            let start = src
                .find(marker)
                .unwrap_or_else(|| panic!("找不到 {marker}"));
            let rest = &src[start..];
            let body = &rest[..rest.find("\n}\n").unwrap_or(rest.len())];
            assert!(
                body.contains("register_remote_capability("),
                "{marker} 必须在导航前把远程 capability 绑定到实际 origin：{body}"
            );
        }
    }
}

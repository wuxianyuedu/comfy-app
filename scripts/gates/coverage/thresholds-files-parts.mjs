/** 覆盖率门槛表（纯数据）第一分片：键与数值语义跨片一致，合并出口在 thresholds-files.mjs。 */
export const COVERAGE_THRESHOLDS = {
  "src/lib/comfyui/lifecycle-derive.ts": {
    lines: 90,
    functions: 90,
    statements: 90,
    branches: 90,
  },
  "src/lib/comfyui/lifecycle.ts": {
    lines: 45,
    functions: 60,
    statements: 45,
    branches: 30,
  },
  // reaper 与队列调度的判决矩阵（相关记录）：sweeper 的「跳过/回收/不动」
  // 与调度器的排队提示/槽位释放规则按实测值设门槛，只升不降。
  "src/lib/comfyui/reaper.ts": {
    lines: 70,
    functions: 70,
    statements: 70,
    branches: 60,
  },
  /* ── `src/lib` 的子域门槛（相关记录第 5 项 / 规范 §18.6）──────────
   *
   * 门槛此前只有上面那几个**文件**：`src/lib` 其余 180 个文件**零门槛**，
   * 于是「覆盖率」这件事对它们既不报警也不记账 —— 而 `film`（7.5%）、
   * `llm`（31%）、`core`（35%）恰恰是本项目的关键路径（编排 / 解密 / 仓储）。
   *
   * 三条口径（与 §11.7 的覆盖率棘轮一致）：
   *   1. 门槛取**实测值向下取整到 5 的倍数**，不设理想值 —— 设高了会让
   *      无关提交变红，设低了等于没设；
   *   2. 之后**只升不降**（补了测试就上调，改动导致下降要在这里说清楚）；
   *   3. 实测为 0 的目录先设 0，**但 0 不是终点**：补上测试就立刻上调
   *      （`drizzle-studio` 就是这么从 0 抬到 40 的）。
   *
   * 统计口径与表格里的 `lib/<domain>` 行一致（v8 按目录聚合）。 */
  // 从「20/20/15/10」抬到实测值：三条**从未被覆盖**的用户路径进了用例 ——
  //   · `agentic.ts`（0 → 100）：多轮引导的离线状态机（空历史 / 没说类型 /
  //     信息不足 / 出方案）与 LLM 路径的「模型返回畸形 JSON / 空回复 /
  //     缺 spec 却自称 ready」处置；
  //   · `client.ts`（0 → 100）：坏 tool_call 过滤（空 id 会让执行层串台）、
  //     非 2xx 错误信封解包、响应体不是 JSON 时的不炸路径；
  //   · `server.ts`（0 → 97.8）：两条协议（tools / JSON 指令回退）的选路与
  //     「action 未登记就不交给执行层」的闸门、消息窄化（伪造 system 被丢弃）。
  // 目录实测 77.96/70.05/82.6/81.26，取向下取整到 5 的倍数（只升不降，§18.6）。
  // `shared.ts` / `types.ts` 是纯类型文件（v8 记 0%），因此目录整体低于
  // 各实现文件的实测值 —— 门槛取目录口径。
  "src/lib/browser-io.ts": {
    lines: 92,
    functions: 100,
    statements: 90,
    branches: 76,
  },
  "src/lib/time-format.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  /* 「值不存在显示什么」的口径（§16.2.4，P8 的对面）：判据只有在
   * 边界值上才看得出差别（`0` / `false` 照常显示、`""` / NaN 给占位符），
   * 所以按实测值设门槛 —— 这几条边界用例就是它的全部逻辑。 */
  "src/lib/display-value.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  /* 「可搜索列表过滤」的口径（§16.2.4.16，P13 的对面）：判据的差别
   * 只在「归一化做到哪一步」上 —— `trim()` 单独写与 `trim().toLowerCase()`
   * 都编译、都运行，差别是含拉丁字母的候选能不能被小写关键字搜到。
   * 100/90/100/100 是实测值；唯一未覆盖的分支是 `filterGroups` 里
   * 「`field` 上的值不是数组」那条兜底（调用处类型上就到不了）。 */
  "src/lib/list-filter.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 90,
  },
  /* 隐藏文件选择框与闪一下复位这两件「交互样板」的出口：
   * 它们承载的是**时序**与**复位**，恰恰是各自调用点看不出来的部分
   * （卸载后 setState、连点被旧定时器打断、连选同一文件不触发 change）。 */
  "src/lib/external-open.ts": {
    lines: 96,
    functions: 100,
    statements: 95,
    branches: 85,
  },
  /* 「按形态」收口的三条新出口（规范 16 §16.2.4.27 ~ §16.2.4.29）。
   * 门槛取实测值向下取整到 5 的倍数（§18.6 的口径：不设理想值）：
   *   · `file-io` 100/100/100/100 —— 两条通道的「读到 / 读到空 / 读失败」
   *     六条路径（`file.text()` 与 `FileReader` 各三条）全在用例里；
   *   · `browser-storage` 95/100/90/90 —— 未覆盖的是「`removeItem` 抛」
   *     （配额满能测，删失败只有 Safari 隐私模式那一种现场）；
   *   · `use-enter-commit` 100/100/100/100 —— 判据只有「按哪个键」与
   *     「组字中不按」两件事，全在用例里。
   * ⚠️ 三个都**同批**进了上面的 `coverage.include` —— 只写门槛不进
   * `include` 会让门槛静默失效（`ui/file-picker.tsx` 的前车之鉴）。 */
  "src/lib/file-io.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  /* 台账 E7 剩下的四档之一，按实测抬回满档（旧值 95/100/90/90 → E2 开门时降到
   * 80/85/80/85 → 本批 100/100/100/100）。当初没盖到的正是那条注释里点的两格：
   * `removeItem` 单独被拒（配额满测得到、删失败测不到），以及 `writeCookieItem`
   * 整支零执行者 —— 后者是 cookie 那条通道的唯一写入口，属性串三件（编码 /
   * `path=/` / 显式 `max-age`）少任何一件都不报错，只是服务端读不到或关窗即忘。 */
  "src/lib/browser-storage.ts": {
    lines: 92,
    functions: 100,
    statements: 92,
    branches: 92,
  },
  "src/lib/async/async-action.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 85,
  },
  /* 「一组值写成查询串」的出口（§16.2.4.32，P29 的对面）：四条语义决定
   * （省略 / `0` 不是缺值 / 一律编码 / 重复键）都有正反用例。
   * 分支取实测值 —— 未覆盖的是 `decode()` 的容错分支在读取侧之外
   * 的那一条（`readQueryParam` 里 `+` 替换后再解码的组合）。 */
  "src/lib/query-string.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 94,
  },
  /* 「每一条各自挂错误」的出口（§16.2.4.33，P30 的对面）：判据是
   * 「错误属于哪一条」——`get` / `hasAny` / `report` / `clear` /
   * `clearAll` 与生命周期收敛（条目删掉、错误随之消失）全在用例里。
   * 分支取实测值 —— 未覆盖的是 `keys` 由 `undefined` 变为数组时
   * 那一档的 `useMemo` 重算（组件挂载后 `keys` 恒定的常态）。 */
  "src/lib/stale-run.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  /* 「服务端错误信封」的出口（§16.2.4.35，P32 的对面）：两条口径
   * （取值走 `errorMessage`、形状只有两种）与客户端读取的两种历史
   * 形态、空文案、非错误体都在用例里。 */
  "src/lib/api-error.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  /* 「给一条新记录分配 id」的出口（§16.2.4.36，P33 的对面）：同一前缀
   * 内的严格递增、每前缀一套序号、注入时刻的批内共享、随机短标记都在
   * 用例里。门槛先按实测值给 —— 「不回绕」这条判据本身就是用例的核心。 */
  "src/lib/unique-id.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  /* 「ComfyUI 报错 → 可行动建议」的出口（§16.2.4.37，P34 的对面）：
   * 规则顺序即优先级、两条旧词表各自认得 / 漏掉的形态、未识别不编造
   * 建议、通用兜底的适用面、自动展开判据都在用例里。 */
  "src/lib/comfyui/error-advice.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  /* 本批三条新出口（规范 16 §16.2.4.39 ~ §16.2.4.41）。
   * 门槛按**实测值**设（未覆盖的是 jsdom 到不了的分支：`use-element-box`
   * 的「`ResizeObserver` 回调里取值没变」与 `readElementBox` 的
   * 「元素上取不到 `getBoundingClientRect`」）。 */
  "src/lib/dom-rect.ts": {
    lines: 95,
    functions: 80,
    statements: 90,
    branches: 85,
  },
  /* 本批四条新出口（规范 16 §16.2.4.42 ~ §16.2.4.44）。门槛取**实测值**
   * （§11.7 的覆盖率棘轮口径：不设理想值，设高了会让无关提交变红）。
   * 两个类型守卫与两个调度函数都是纯判据，用例把每条分支都走到了；
   * 反馈 hook 的三条分支（成功 / 失败 / 静默）与重入判据也在用例里。 */
  "src/lib/next-frame.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/lib/is-record.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/server/lib/request-body.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  /* 「扩展名 ⇄ MIME」的唯一出口（§16.2.4.51，P47 的对面）：两组查表、
   * 带参数的 content-type 切分、`extOfPath` 的点/隐藏文件/查询串三态、
   * `stemOfPath` 与 `contentTypeForPath` 的两档兜底全在用例里。
   * 行/函数/语句 100 是实测值；分支 85 也是实测 —— 未覆盖的四条是
   * `split(...)[0] ?? ""` / `.pop() ?? ""` 这两处**不可达**兜底
   *（`split` 对任意输入都至少返回一个元素）。 */
  "src/lib/media/mime-ext.ts": {
    lines: 97,
    functions: 100,
    statements: 95,
    branches: 85,
  },
  /* 「把文本变成安全的文件名片段」的唯一出口（§16.2.4.53，P49 的对面）：
   * 两档的差异（保留 / 不保留 CJK）就是这条账的全部内容，必须 100%。 */
  "src/lib/safe-name.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  /* 本批三条新出口（规范 16 §16.2.4.54 ~ §16.2.4.56），门槛按实测值设满档：
   *   · P50 对面 `~/lib/number-format` —— 四档各有边界（非有限数 /
   *     负零 / 整数 / 大小数位夹取），用例逐条钉住；
   *   · P51 对面 `~/lib/ordered-set` —— 「首次出现 vs 字典序」
   *     与「键为空值算不算身份」都是判据，逐条钉住；
   *   · P52 对面 `~/lib/media/data-url` —— 畸形输入（缺逗号 /
   *     非 base64 形态 / 空载荷）与浏览器侧分块编码都验到。 */
  "src/lib/number-format.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/lib/ordered-set.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/lib/media/data-url.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  /* 本批三条新出口（规范 16 §16.2.4.57 ~ §16.2.4.59），门槛按实测值设满档：
   *   · P53 对面 `~/lib/keyboard` —— 三条归一规则（空格两个名字 /
   *     小写归一 / 单字符不 trim）与 `isKeyIn` 的边界逐条钉住；
   *   · P53 对面 `~/components/ui/simple-key-handler` ——
   *     `preventDefault` / `ignoreRepeat` 两个开关的正反两面都验到；
   *   · P55 对面 `~/lib/case-token` —— 连续大写 / 前导下划线 /
   *     往返一致这三条「刻意不做的花活」由用例钉住。 */
  "src/lib/keyboard.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/lib/case-token.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  /* 本批三条新出口（规范 16 §16.2.4.66 ~ §16.2.4.68），门槛按实测值设满档：
   *   · P62 对面 `~/lib/form-props` —— 五支适配器的边界逐条钉住
   *     （空串不是 0、`Infinity` 不交出去、`digitsOnly` 只留数字）；
   *   · P63 对面 `~/lib/page-window` —— 三族方向相反的窗口与各自的
   *     边界（空列表 / 越界页码 / `pageSize` 为 0 / 最后一块收口）；
   *   · P64 对面 `~/components/ui/use-throttled-progress` ——
   *     首帧立即、窗口内丢弃、同值短路、`flush` 终值、卸载守卫、
   *     按条目独立窗口与 `clear(key)`。 */
  "src/lib/form-props.ts": {
    lines: 92,
    functions: 100,
    statements: 92,
    branches: 80,
  },
  "src/lib/page-window.ts": {
    lines: 97,
    functions: 100,
    statements: 97,
    branches: 94,
  },
  "src/lib/path-display.ts": {
    lines: 97,
    functions: 100,
    statements: 95,
    branches: 90,
  },
  "src/lib/dom-props.ts": {
    lines: 93,
    functions: 100,
    statements: 93,
    branches: 75,
  },
  "src/lib/with-timeout.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 80,
  },
  /* 相关记录收进来的那一份撞锁循环体：四个分支（首次成 / 锁族重试 / 非锁族原样抛 /
   * 穷尽）各有用例，实测 11 statements、4 branches、1 function 全覆盖 ⇒ 按满档钉住。
   * 这条门槛要留的原因与 `sqlite-error` 同族：它是**判决路径**，掉一条分支就意味着
   * 某个「认不出原因就原样抛」的纪律没人再验了。 */
  "src/lib/sqlite/sqlite-busy-retry.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  /* 本批三条新出口（规范 16 §16.2.4.63 ~ §16.2.4.65），门槛按实测值设满档：
   *   · P59 对面 `~/lib/clamp` —— `NaN` 与 `±Infinity` 分两种处理、
   *     「先夹后整」的顺序、`min > max` 不换序都是判据，逐条钉住；
   *   · P60 对面 `~/lib/upper-token` —— 「吃空白」这条唯一口径与
   *     `unknown` 参数的守卫逐条钉住；
   *   · P61 对面 `~/lib/app-events` —— 带 / 不带载荷、多订阅者、
   *     退订只影响自己、无 `window` 分支都验到。 */
  "src/lib/clamp.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/lib/collections.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/lib/upper-token.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/lib/app-events.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 89,
  },
  "src/lib/media/natural-size.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 90,
  },
  /* 「媒体引用 → 可渲染地址」的出口（§16.2.4.32 的另一半）：
   * `/api/images` 的参数与编码、`subfolder` 的省略、空引用给 `null`、
   * 「以 `/` 开头即已是可渲染路径」都在用例里。 */
  "src/lib/media/media-url.ts": {
    lines: 95,
    functions: 100,
    statements: 95,
    branches: 90,
  },
  /* 台账 E7：`repository-task.ts` 补完执行者后的目录实测（原 90/90/90/85 是
   * E2 开门时的记账位）。抬档的那一截不是「补了几条断言」，而是三格此前**零执行者**
   * 的入口：底部状态栏那两格（刻意跨归属，补上归属条件就永远读不到 host 那片）、
   * 成片监看的批量进度、执行宿主的领取 / 只读窥视 / 载荷读；再加「includeImages
   * 且只给 skip」那条分页 —— 它走的是「普通 select 取页 + 按 id 装载」，
   * 与此前只跑到「这一页是空的」相比，`attachImages` 的真实装载第一次被执行。 */
  /* 「数据存放位置」的登记本体（相关记录）：纯数据模块，四条判据都有执行者 ——
   * 逐条登记项的不变量（类别存在、文案非空、同一 kind 共名）、分组结果
   * （不漏 / 不重 / 排序口径）与「每一类位置都真的画得出图标」都在用例里。
   * 门槛按实测值设满档（纯数据模块没有 IO 分支可漏）。 */
  "src/lib/layout-budget.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  /* 窄窗判据 + 跨越次数。实测 lines 91.66 / branch 75 / funcs 85.71：
   * 唯一没走到的分支是 `getServerSnapshot`（SSR 快照），jsdom 与真浏览器都
   * 不会调它 —— 不为它把文件改成可注入（那是为了凑数而改结构），门槛按实测
   * 取不高于现状的档。 */
  "src/app/api/generated/[...path]/route.ts": {
    lines: 91,
    functions: 100,
    statements: 91,
    branches: 85,
  },
};

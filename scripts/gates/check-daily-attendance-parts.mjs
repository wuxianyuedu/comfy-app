import { cnbJson } from "../ship/ship-exec.mjs";

/**
 * 一条「按事件名认得到、按档让开」的派发。
 *
 * @typedef {object} Stray
 * @property {string} sn 那一跑的构建号
 * @property {string[]} names 平台写在那一跑上的流水线名（可以是空数组 —— 平台没给名时）
 */

/**
 * 「列表 + 逐格详情 + 现在时刻」→ 一句结论（纯函数，用例从这里注入）。
 *
 * 两份形状写成 `@typedef` + `@property`（每行带中文说明），不写多行内联
 * `@param {{…}}`：内联那种类型的**续行**会被注释语言判据（§12.4.6）当普通注释行读，
 * 而 `any` / `details` 这类标识符凑够三个词就构成「疑似英文句子」—— 实测在这里红过一次。
 *
 * @typedef {object} AttendanceInput
 * @property {any[]} builds 平台列表那份（项里要有 `event` / `createTime` / `sn`）
 * @property {Array<{sn: string, json: any}>} [details] `sn → get-build-status -v 那份 JSON` 的配对；可为空 ⇒ 判「取不到逐格」
 * @property {number} now 现在时刻（毫秒）
 * @property {number} [windowHours] 窗口小时数，缺省取 `DEFAULT_WINDOW_HOURS`
 * @property {readonly string[]} [lanes] 这一档的流水线名名单，缺省取 `DAILY_ATTENDANCE_LANES`（用例可注入别的档）
 *
 * @typedef {object} AttendanceVerdict
 * @property {"present" | "absent" | "cancelled" | "running" | "unknown"} verdict 落在哪一档
 * @property {number} code 三态退码：0 出勤 / 1 缺勤 / 2 没结论或取不到读数
 * @property {string} headline 念给人的那一句
 * @property {string[]} evidence 逐格读数
 * @property {number | null} ageHours 距「现在」几小时；认不出来时 null
 * @property {string | null} sn 判的是哪一跑；一次派发都没有时 null
 *
 * @param {AttendanceInput} input 列表 + 逐格详情 + 现在时刻
 * @returns {AttendanceVerdict} 判定与逐格读数
 */

/**
 * 翻页的单位（一页几条）。**它不是窗口** —— 窗口只有上面那一把尺子；这条只决定
 * 「一次问平台要多少行」。忙的一天里 60 条只回到约 7.5 小时，所以它单独盖不住 36h。
 */
export const FETCH_PAGE_SIZE = 60;

/**
 * 往回最多翻几页 —— **上界不是「够了」的结论**：撞到它就拿 `covered=false` 收，
 * 由调用方念「没取满窗口 ⇒ 不判」。（按实测密度 36h 约 4 页，留一倍余量。）
 */
export const FETCH_MAX_PAGES = 8;

/**
 * 这一条构建算不算「每日那一跑」的一次派发。
 *
 * 定时档的执行者已迁 GitHub Actions：`.cnb.yml` 不再有 `crontab:` 事件，每天那一跑由
 * `.github/workflows/daily.yml` 的 schedule 起。**但这里仍认 `crontab:` 前缀** ——
 * 本判据读的是平台**历史**构建列表，迁移前的派发确实以那个事件名留着；把它删掉
 * 等于让窗口跨过迁移点时少掉一半样本，念出一次假缺勤。认候选与「现在谁在执行」
 * 是两件事：后者由 `DAILY_LANE_PIPELINES` 与 GA 侧出勤判据答。
 * 两条手点 / API 触发口留在 CNB，不自动触发，只在有人明确要复验时才算一次派发。
 *
 * @param {any} build 平台列表里的一项
 * @returns {boolean} 是不是每日类
 */
export function isDailyDispatch(build) {
  const event = String(build?.event ?? "");
  return (
    event.startsWith("crontab:") || event === "web_trigger_daily" || event === "api_trigger_daily"
  );
}

/**
 * 把平台那份「一层套一层」的返回收成数组。
 *
 * `cnb … -v` 的 JSON 是 `{status, header, data: {total, data: [...]}}`（实测：
 * `x-cnb-total: 1959` 那一页），所以列表在 `json.data.data` —— 只看 `json.data`
 * 会拿到一个对象，然后判据念出一句「取不到构建列表」。这一层解包写得宽容，
 * 是因为两种形状（列表直挂 / 套一层）在真实返回里都出现过。
 *
 * @param {any} json 解析出来的响应
 * @returns {any[] | null} 数组；认不出形状回 null（由调用方念「未校验」）
 */
export function asBuildArray(json) {
  const first = json?.data ?? json;
  if (Array.isArray(first)) {
    return first;
  }
  if (Array.isArray(first?.data)) {
    return first.data;
  }
  return null;
}

/**
 * 取**一页**构建列表（**不按事件过滤** —— 每日类有三个事件名、其中那个 crontab 还带小时，
 * 过滤条件本身就是一条会漂的清单；拿回整份再按前缀认，见 `isDailyDispatch`）。
 *
 * `ci-build-readout.mjs` 的 `fetchBuildList()` 是按单一事件查的，所以这里只能自己发一次
 * 同形状的命令 —— 复用的是它那条 `cnbJson` 通道，不是重拼 `cnb` 的起法。
 *
 * 平台按 `createTime` **新→旧**返回（实测第 1 页最早 08:59Z、第 2 页 03:06Z 起，中间无空洞），
 * 所以「翻到某页的最早一条已经早于地平线」就是覆盖判定的依据 —— 不必拿顺序去赌。
 *
 * @param {(cmd:string,args:string[])=>any} run 执行者
 * @param {string} slug 仓库路径
 * @param {number} page 第几页（从 1 起）
 * @param {number} pageSize 一页几条
 * @returns {any[] | null} 这一页；取不到时 null（由调用方念「未校验」）
 */
export function fetchBuildPage(run, slug, page, pageSize = FETCH_PAGE_SIZE) {
  const res = cnbJson(run, [
    "build",
    "get-build-logs",
    "--repo",
    slug,
    "--page",
    String(page),
    "--page-size",
    String(pageSize),
    "-v",
  ]);
  return asBuildArray(res?.json);
}

/**
 * 一页里最早那条的时刻（列表新→旧 ⇒ 取最后一项）。认不出来回 null。
 *
 * @param {any[]} builds 一页或整份列表
 * @returns {number | null} 毫秒时刻
 */
export function oldestCreateTime(builds) {
  const rows = Array.isArray(builds) ? builds : [];
  const last = rows.at(-1);
  const parsed = Date.parse(String(last?.createTime ?? ""));
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * 按**时间地平线**取数：翻页往回取，直到最早一条早于 `now - windowHours`、或翻到列表末尾、
 * 或撞到页数上界。
 *
 * 为什么不是「取最近 N 条就够」（相关记录）：**N 条折算多久由当天多忙决定，不由判据决定**。
 * 实测会话密集的一天里 60 条只回到 7.5 小时，而这里声明的窗口是 36 小时 —— 于是
 * 「窗口内没有每日派发」这句话有一半概率其实是「我没取到」。判据把前者念出来，账上就落成
 * **假缺勤**（出勤那侧退 1）或**假「无事可立」**（立案那侧被 `--no-block` 按成 0，平台读数是
 * 一格 success）。盖不住就明说盖不住，这一格按未校验收 —— 「取不到」既不是「没有」也不是「绿」。
 *
 * @param {{run:(cmd:string,args:string[])=>any, slug:string, windowHours:number,
 *   now?:number | undefined, pageSize?:number | undefined, maxPages?:number | undefined}} input 窗口与执行者
 * @returns {{list:any[]|null, covered:boolean, pages:number, oldestMs:number|null, note:string}}
 *   `list=null` 是第一页就没取到；`covered=false` 是**没资格判「窗口内没有」**
 */
export function fetchBuildsCoveringWindow({
  run,
  slug,
  windowHours,
  now = Date.now(),
  pageSize = FETCH_PAGE_SIZE,
  maxPages = FETCH_MAX_PAGES,
}) {
  const horizonMs = now - windowHours * 3_600_000;
  /** @type {any[]} */
  const list = [];
  let pages = 0;
  /** @type {number | null} */
  let oldestMs = null;
  let exhausted = false;
  /** @type {string | null} 中途断掉的原因（没断就是 null） */
  let broke = null;
  while (pages < maxPages) {
    const batch = fetchBuildPage(run, slug, pages + 1, pageSize);
    if (batch === null) {
      broke = `第 ${pages + 1} 页取不到（已翻 ${pages} 页）`;
      break;
    }
    pages += 1;
    list.push(...batch);
    oldestMs = oldestCreateTime(batch) ?? oldestMs;
    /* 不满一页 = 平台后面没有更多历史了：这时窗口**天然被盖住**（再往回是空，不是没取到）。 */
    if (batch.length < pageSize) {
      exhausted = true;
      break;
    }
    if (oldestMs !== null && oldestMs <= horizonMs) {
      break;
    }
  }
  const covered = broke === null && (exhausted || (oldestMs !== null && oldestMs <= horizonMs));
  const span = `${pages} 页 / ${list.length} 条 · 最早 ${
    oldestMs === null ? "(认不出时刻)" : new Date(oldestMs).toISOString()
  }`;
  return {
    list: pages === 0 && broke !== null ? null : list,
    covered,
    pages,
    oldestMs,
    note:
      broke ??
      (covered
        ? `取满窗口（${windowHours}h）：${span}${exhausted ? " · 已到列表末尾" : ""}`
        : `没取满 ${windowHours}h 窗口，撞在页数上界：${span}`),
  };
}

/**
 * 给「挑出来的那几跑」补取逐格详情。
 *
 * 返回里**带着列表那一侧的 sn**：`get-build-status -v` 只给 `status` + `pipelinesStatus`
 * （实测），自己说不出它是哪一跑。对齐只能在这里做 —— 让判定去「拿第一条详情凑到最近那次
 * 派发上」是张冠李戴的形状。
 *
 * ⚠️ 这个函数**只管取，不管挑**（`isDailyDispatch` 那一刀留在 `fetchDailyDetails`）：
 * 「哪几跑要取详情」在两个消费点上答案不同 —— 每日档按事件认「上一跑」，PR 档取的是
 * **这一跑自己**（它带着 `CNB_BUILD_ID`，压根不用认事件）。把过滤写死在这里，
 * 第二个消费点就只能抄一份（§12.12）。
 *
 * @param {(cmd:string,args:string[])=>any} run 执行者
 * @param {string} slug 仓库路径
 * @param {any[]} builds 列表（调用方已挑好，按执行顺序）
 * @returns {Array<{sn:string,json:any}>} 详情（取不到的那跑就不出现，不冒充成「跑坏了」）
 */
export function fetchBuildDetails(run, slug, builds) {
  const out = [];
  for (const build of (Array.isArray(builds) ? builds : []).slice(0, 3)) {
    const sn = String(build?.sn ?? "");
    if (sn === "") {
      continue;
    }
    const res = cnbJson(run, ["build", "get-build-status", "--repo", slug, "--sn", sn, "-v"]);
    if (res?.json) {
      out.push({ sn, json: res.json });
    }
  }
  return out;
}

/**
 * 最近几跑里**每日类派发**的逐格详情（最多三跑，够定位「上一次」）。
 *
 * @param {(cmd:string,args:string[])=>any} run 执行者
 * @param {string} slug 仓库路径
 * @param {any[]} builds 列表
 * @returns {Array<{sn:string,json:any}>} 详情（取不到的那跑就不出现）
 */
export function fetchDailyDetails(run, slug, builds) {
  return fetchBuildDetails(
    run,
    slug,
    (Array.isArray(builds) ? builds : []).filter(isDailyDispatch),
  );
}

/**
 * 取一个 `--<flag> <值>` 形态的参数（没给回空串 —— 这几格「没给」与「给了空值」是同一件事）。
 *
 * @param {string[]} argv 进程参数
 * @param {string} flag 旗标名
 * @returns {string} 值，或空串
 */
export function flagValue(argv, flag) {
  const at = argv.indexOf(flag);
  return at === -1 ? "" : (argv[at + 1] ?? "");
}

/**
 * 输出一份结论（文本 / JSON 同形）。`coverage` 只在拿得出依据时多带一个键。
 *
 * @param {AttendanceVerdict} out
 * @param {boolean} asJson
 * @param {{label:string,text:string} | null} coverage
 */
export function emitAttendance(out, asJson, coverage) {
  const payload = coverage ? { ...out, coverage } : out;
  if (asJson) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
  console.log(`[daily-attendance] ${out.headline}`);
  if (coverage) {
    console.log(`[daily-attendance] ${coverage.label}：${coverage.text}`);
  }
  for (const line of out.evidence) {
    console.log(line);
  }
}

/**
 * 逐界面设计审计 · 渲染态层 —— **怎么走到某一屏**（ISSUE #6134）。
 *
 * 这里只回答「这一屏怎么打开」：路由页直接 `goto`；工作区视图点侧栏那一项并等它的
 * `[data-view]` 容器成为当前页；项目级视图先进第一个项目再点左侧列表（本地库没有项目时，缺省点名「进不去」而不是写库；
 * 带给 `--seed-empty-project` 才经应用自己的「新建创作 → 命名 → 创建项目」流程建一个空项目）；
 * 打开动作。**不读任何设计读数**（那是 `screen-render.mjs` 的事），也一次不判界面好坏。
 *
 * 单独成文件的理由是基础设施层的文件长度硬闸（§12.6 R5：超 900 行即阻断）。
 *
 * ⚠️ 本文件是 `.mjs`（纯 JS 解析）—— **不能写 `export type`**，类型走 JSDoc 注解。
 */

/** @typedef {import("@playwright/test").Page} Page */

/**
 * 打开一屏的结果：成功时可能带上「本次建过空项目」这件事（读的人要看得见这次动过库）。
 *
 * @typedef {{ ok: true, seeded?: string } | { ok: false, reason: string }} OpenResult
 */

/**
 * 项目页左侧列表分三组（`ProjectSectionRail.tsx`）：入口（概览 / 画布，在第一段小标题之前）→
 * 创作阶段（编号六段，选中时标 `aria-current="step"`）→ 素材与成果（资源库 / 产出 / 成片）。
 * 按名字找会撞：「成片合成」那一阶段排在「成片」之前，而两者都带「成片」—— 所以按组定位。
 */
const RAIL_HEAD = 'nav[aria-label="项目分区"] button:not(p ~ button)';
const RAIL_TAIL = 'nav[aria-label="项目分区"] p:has-text("素材与成果") ~ button';
/** 素材与成果那一组的名字（与 `ProjectSectionRail.tsx` 的 `TAIL_ENTRIES` 同一份）。 */
const RAIL_TAIL_LABELS = new Set(["资源库", "产出", "成片"]);

/** 按 `--seed-empty-project` 建的那个空项目叫什么（报告与读数里原样念出来）。 */
export const SEED_PROJECT_NAME = "设计审计样例项目";

/**
 * 等页面安静下来：网络空闲尽力等（长连接到不了不算失败），再静置一小会儿。
 *
 * @param {Page} page
 * @param {number} settleMs
 */
async function settlePage(page, settleMs) {
  try {
    await page.waitForLoadState("networkidle", { timeout: 15_000 });
  } catch {
    /* 应用有长连接（WS / 轮询），「网络空闲」不一定到得了 —— 不当成失败。 */
  }
  await page.waitForTimeout(settleMs);
}

/**
 * 等某个视图容器成为当前页。
 *
 * @param {Page} page
 * @param {string} viewId
 * @returns {Promise<boolean>}
 */
async function waitActiveView(page, viewId) {
  try {
    await page.waitForSelector(`[data-view="${viewId}"]:not([aria-hidden="true"])`, {
      timeout: 20_000,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * 侧栏导航项的可访问名匹配（ISSUE #6210）：**名字前缀 + 词边界**，不是完整名精确匹配。
 *
 * 导航项可以在名字后面挂角标（队列在「生图已暂停」时多一枚「暂停」，可访问名变成
 * 「队列 暂停」）—— `exact: true` 比的是完整可访问名，角标一挂就找不到。词边界
 * `(?:\s|$)` 保证「队列」不误中「队列屏」这类更长的名字。
 *
 * @param {string} label 侧栏导航项的本名（不含角标）
 * @returns {RegExp}
 */
export function navNamePattern(label) {
  /* String.raw 两处都是「源码里不写 `\\`」的清零批形态：替换串 `\$&` = 反斜杠 + 命中文。 */
  const escaped = label.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  return new RegExp(String.raw`^${escaped}(?:\s|$)`, "u");
}

/**
 * 点侧栏一枚导航项（可访问名 = 名字 + 可选角标，前缀 + 词边界匹配）。
 *
 * 侧栏找不到时回落**命令面板**：同一函数还依赖「侧栏分组展开」——分组折叠时按钮
 * 根本不在 DOM 里（ISSUE #6210 读出的第二形态）。面板两条都不受影响，读数工具
 * 要的是「到达那一屏」，不是「必须点侧栏」；两路都失败才报错，原因并排给出。
 *
 * @param {Page} page
 * @param {string} label
 * @param {string} viewId
 * @returns {Promise<OpenResult>}
 */
async function clickNav(page, label, viewId) {
  const button = page.getByRole("button", { name: navNamePattern(label) }).first();
  let visible = false;
  try {
    await button.waitFor({ state: "visible", timeout: 15_000 });
    visible = true;
  } catch {
    /* 侧栏上没有这一项（分组折叠着 / 角标把名字改了）—— 落到命令面板那一路。 */
  }
  if (visible) {
    if (await button.isDisabled()) {
      return { ok: false, reason: `侧栏「${label}」是禁用的（即将推出）` };
    }
    await button.click({ timeout: 15_000 });
    if (await waitActiveView(page, viewId)) {
      return { ok: true };
    }
    return { ok: false, reason: `点了侧栏「${label}」之后，「${viewId}」视图没有成为当前页` };
  }
  const viaPalette = await openViewViaPalette(page, label, viewId);
  if (viaPalette.ok) {
    return viaPalette;
  }
  return {
    ok: false,
    reason: `侧栏上找不到「${label}」（侧栏分组可能折叠着）；命令面板这一路也没到：${viaPalette.reason}`,
  };
}

/**
 * 进第一个项目：先到「所有项目」那一屏（「项目」分组头行，ISSUE #6232 起它兼作这一屏的
 * 常驻入口），点第一张项目卡。
 *
 * 项目卡按结构定位 —— 这一屏的**第一个按钮是表头的「刷新」**，不是项目卡：按「第一个按钮」
 * 点会点错（空库里测不出来，读代码读出来的）。
 *
 * @param {Page} page
 * @param {boolean} seed 本地库没有项目时，要不要经应用自己的流程建一个空项目（会写库）
 * @returns {Promise<OpenResult>}
 */
async function enterProject(page, seed) {
  /* 「项目」分组头行兼作「所有项目」视图的常驻入口（ISSUE #6232）：直接点它；
   * #6210 的前缀 + 词边界匹配保证「项目」不误中「新建项目」这类更长的名字。 */
  const opened = await clickNav(page, "项目", "works");
  if (!opened.ok) {
    return opened;
  }
  const view = page.locator('[data-view="works"]:not([aria-hidden="true"])');
  const firstCard = view
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: /画布项目/u }) })
    .getByRole("button")
    .first();
  const emptyState = view.getByText("还没有画布项目");
  /* 列表可能是骨架态：等到「有卡」或「空态」任一出现再判，不拿加载中当空库。 */
  await Promise.any([
    firstCard.waitFor({ state: "visible", timeout: 20_000 }),
    emptyState.waitFor({ state: "visible", timeout: 20_000 }),
  ]).catch(() => null);
  if ((await firstCard.count()) === 0) {
    return seed
      ? seedEmptyProject(page)
      : {
          ok: false,
          reason:
            "「项目」屏上没有任何项目卡（本地库没有项目）—— 要探项目级视图，先在应用里新建一个项目；或带 --seed-empty-project，让本工具经应用自己的流程建一个空项目",
        };
  }
  await firstCard.click({ timeout: 15_000 });
  return (await waitActiveView(page, "project"))
    ? { ok: true }
    : { ok: false, reason: "点了第一张项目卡之后，项目页没有成为当前页" };
}

/**
 * 本地库没有项目时，经应用自己的「新建创作 → 命名 → 创建项目」流程建一个**空项目**。
 *
 * **会写库**：只在 `--seed-empty-project` 点名时做（缺省一次也不写）。建完应用自己会落到
 * 项目主页（项目已设为活跃）。造的是「一个项目都没有」之后最小的真实状态，不是运行数据 ——
 * 要运行数据才出现的屏（镜头评审）仍然到不了，不在这里凑。
 *
 * @param {Page} page
 * @returns {Promise<OpenResult>}
 */
async function seedEmptyProject(page) {
  try {
    await page
      .locator('[data-view="works"]:not([aria-hidden="true"])')
      .getByRole("button", { name: "新建创作" })
      .first()
      .click({ timeout: 15_000 });
    const dialog = page.getByRole("dialog");
    await dialog.waitFor({ state: "visible", timeout: 15_000 });
    await dialog.getByPlaceholder("项目名称（必填）").fill(SEED_PROJECT_NAME);
    await dialog.getByRole("button", { name: "创建项目" }).click({ timeout: 15_000 });
    await dialog.waitFor({ state: "hidden", timeout: 30_000 });
  } catch (error) {
    return {
      ok: false,
      reason: `建空项目没走通（新建创作 → 命名 → 创建项目）：${
        error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error)
      }`,
    };
  }
  return (await waitActiveView(page, "project"))
    ? { ok: true, seeded: SEED_PROJECT_NAME }
    : { ok: false, reason: "建完空项目之后，项目页没有成为当前页" };
}

/**
 * 用命令面板切到一个视图（不依赖侧栏分组是否展开、导航项是否带「暂停」角标）。
 *
 * @param {Page} page
 * @param {string} label 视图名（命令面板里显示的名字）
 * @param {string} viewId `[data-view]` 容器 id
 * @returns {Promise<OpenResult>}
 */
async function openViewViaPalette(page, label, viewId) {
  try {
    const input = page.getByPlaceholder("搜索视图…");
    for (let attempt = 0; attempt < 12; attempt += 1) {
      // oxlint-disable-next-line no-await-in-loop -- 热键在水合之后才挂上：没开就重按，这是「一次问一次等」的重试
      if (await input.isVisible()) {
        break;
      }
      // oxlint-disable-next-line no-await-in-loop -- 同上
      await page.keyboard.press("Control+k");
      // oxlint-disable-next-line no-await-in-loop -- 同上：给面板一点出现的时间再判
      await page.waitForTimeout(400);
    }
    await input.waitFor({ state: "visible", timeout: 10_000 });
    await input.fill(label);
    await page
      .getByRole("option", { name: new RegExp(label, "u") })
      .first()
      .click({ timeout: 15_000 });
    return (await waitActiveView(page, viewId))
      ? { ok: true }
      : { ok: false, reason: `命令面板选中「${label}」之后，「${viewId}」视图没有成为当前页` };
  } catch (error) {
    return {
      ok: false,
      reason: `命令面板里打不开「${label}」：${
        error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error)
      }`,
    };
  }
}

/**
 * 打开一个附属界面。
 *
 * @param {Page} page
 * @param {"feedback" | "logs" | "messages" | "palette" | "video-queue"} which
 * @returns {Promise<OpenResult>}
 */
async function openSurface(page, which) {
  try {
    if (which === "palette") {
      const input = page.getByPlaceholder("搜索视图…");
      for (let attempt = 0; attempt < 12; attempt += 1) {
        // oxlint-disable-next-line no-await-in-loop -- 热键在水合之后才挂上：没开就重按，这是「一次问一次等」的重试
        if (await input.isVisible()) {
          break;
        }
        // oxlint-disable-next-line no-await-in-loop -- 同上
        await page.keyboard.press("Control+k");
        // oxlint-disable-next-line no-await-in-loop -- 同上：给面板一点出现的时间再判
        await page.waitForTimeout(400);
      }
      await input.waitFor({ state: "visible", timeout: 10_000 });
    } else if (which === "video-queue") {
      /* 视频队列的入口在队列屏顶栏（ISSUE #6165）：先切到「队列」，再点「视频队列」。
       * 用命令面板切视图，不依赖侧栏分组是否展开 / 「队列」是否被「暂停」角标改掉可访问名。 */
      const queue = await openViewViaPalette(page, "队列", "queue");
      if (!queue.ok) {
        return queue;
      }
      await page.getByRole("button", { name: "打开视频队列" }).click({ timeout: 15_000 });
      await page
        .getByRole("dialog", { name: "视频生成队列" })
        .waitFor({ state: "visible", timeout: 15_000 });
    } else if (which === "logs") {
      await page.keyboard.press("Control+Shift+L");
      await page.locator('[aria-label="应用日志"]').waitFor({ state: "visible", timeout: 15_000 });
    } else if (which === "messages") {
      await page.locator('[aria-label^="系统消息"]').first().click({ timeout: 15_000 });
      await page.getByRole("dialog").waitFor({ state: "visible", timeout: 15_000 });
    } else {
      await page.locator('[aria-label="反馈应用运行问题"]').first().click({ timeout: 15_000 });
      await page.getByRole("dialog").waitFor({ state: "visible", timeout: 15_000 });
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      reason: `打不开这个附属界面（${which}）：${
        error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error)
      }`,
    };
  }
}

/**
 * 把可能还开着的浮层收掉（下一屏不许带着上一屏的弹窗去读）。
 *
 * @param {Page} page
 */
async function closeSurfaces(page) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    // oxlint-disable-next-line no-await-in-loop -- 收浮层是「按一次、看一眼」的串行重试，并发没有意义
    if ((await page.getByRole("dialog").count()) === 0) {
      return;
    }
    // oxlint-disable-next-line no-await-in-loop -- 同上
    await page.keyboard.press("Escape");
    // oxlint-disable-next-line no-await-in-loop -- 同上：等浮层收下去再判
    await page.waitForTimeout(300);
  }
  /* 日志面板不吃 Escape（它是非模态的开关）—— 再按一次它的热键。 */
  if ((await page.locator('[aria-label="应用日志"]').count()) > 0) {
    await page.keyboard.press("Control+Shift+L");
    await page.waitForTimeout(300);
  }
}

/**
 * 把这一屏打开。
 *
 * @param {Page} page
 * @param {string} origin
 * @param {import("./screen-render.mjs").Plan} plan
 * @param {number} settleMs
 * @param {{ seed?: boolean }} [options] 本地库没有项目时建不建空项目（会写库，缺省不建）
 * @returns {Promise<OpenResult>}
 */
export async function openScreen(page, origin, plan, settleMs, options = {}) {
  if (plan.route !== null) {
    await page.goto(`${origin}${plan.route}${plan.hash ? `#${plan.hash}` : ""}`, {
      timeout: 120_000,
      waitUntil: "domcontentloaded",
    });
    await settlePage(page, settleMs);
    if (plan.hash !== null && (await page.locator(`#${plan.hash}`).count()) === 0) {
      /* 分区节一个都没有：多半是整页停在「加载设置失败」降级态（库结构落后于代码时就是这样），
       * 把原因与不动真库的跑法一起念出来，而不是只说「找不到锚点」。 */
      const degraded = await page.getByText("加载设置失败").first().isVisible();
      return {
        ok: false,
        reason: degraded
          ? "设置页停在「加载设置失败」降级态，没有分区可探（多半是库结构落后于代码：状态栏会显示「数据库结构过期」）。" +
            "不动真库的跑法：拷一份 db.sqlite 到 .tmp/ 下，对副本 DATABASE_URL=file:<绝对路径> pnpm db:push，再带同一个 DATABASE_URL 跑本命令"
          : `设置页上找不到分区锚点 #${plan.hash}`,
      };
    }
    return { ok: true };
  }
  if (!page.url().startsWith(`${origin}/workspace`)) {
    await page.goto(`${origin}/workspace`, { timeout: 120_000, waitUntil: "domcontentloaded" });
    await settlePage(page, settleMs);
  }
  try {
    await page.waitForSelector('[data-slot="sidebar-container"]', { timeout: 30_000 });
  } catch {
    return { ok: false, reason: "/workspace 上等不到侧栏（应用壳没挂上）" };
  }
  await closeSurfaces(page);
  /** @type {string | undefined} */
  let seeded;
  if (plan.railLabel !== null) {
    const entered = await enterProject(page, options.seed === true);
    if (!entered.ok) {
      return entered;
    }
    seeded = entered.seeded;
    const label = plan.railLabel;
    const group = RAIL_TAIL_LABELS.has(label) ? RAIL_TAIL : RAIL_HEAD;
    await page.locator(group).filter({ hasText: label }).first().click({ timeout: 15_000 });
    await page
      .locator('nav[aria-label="项目分区"] button[aria-current="page"]')
      .filter({ hasText: label })
      .first()
      .waitFor({ state: "visible", timeout: 20_000 });
  } else if (plan.navLabel !== null) {
    const opened = await clickNav(page, plan.navLabel, plan.id);
    if (!opened.ok) {
      return opened;
    }
  }
  if (plan.open !== null) {
    const opened = await openSurface(page, plan.open);
    if (!opened.ok) {
      return opened;
    }
  }
  await page.waitForTimeout(settleMs);
  return seeded === undefined ? { ok: true } : { ok: true, seeded };
}

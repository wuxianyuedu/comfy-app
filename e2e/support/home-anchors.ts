import { expect, type Page } from "@playwright/test";

/**
 * 首页那一屏的唯一钩子：产品侧由 `WorkspaceViewStack.tsx` 把 `data-view={tab.view}` 落在
 * 每个视图页签的容器上，`home` 就是首页。锚点钉在这一层，用例取到的才一定是「首页屏里
 * 的那个元素」，而不是全页撞名字撞到的第一个。
 */
const HOME_VIEW = '[data-view="home"]';

/**
 * 「应用首页已经渲染出来」的唯一锚点。三份 spec（`smoke` / `critical-flows` / `project-context-refresh`）曾各自把锚点写成首页
 * 欢迎区大标题「灵感从这里开始」，ISSUE #1691 删掉后三处同时红 —— 不是首页坏了，是锚点没了（另两份 visual 用例已按 ISSUE #1620 撤掉，§11.8）。
 * 现锚点是项目区的「新建项目」入口卡：静态（不依赖在线态 / 模型计数 / 最近项目）；页面标题不可用 —— `document.title` 是根布局 metadata（`src/app/layout.tsx`），骨架 / 报错页时值也一样。
 *
 * 口径变更（ISSUE #6397 的现场）：这里原本钉的是「新建画布项目」，#6367 按
 * `docs/PRODUCT.md` 词表把它收敛成推荐词「新建项目」时只改了 `src` 与单测，e2e 锚点
 * 没跟上 ⇒ 首页 7 条用例在每日全量档一起红（单跑同样红，不是 flake）。所以：
 * ① 标签取推荐词；② 取元素一律限定在 {@link HOME_VIEW} 子树里 —— 侧栏底部也有一枚
 * 「新建项目」，全页 `.first()` 会先命中它，那既不是本锚点要判的东西，也把「首页坏了」
 * 和「侧栏坏了」混成同一条红。漂移由 `tests/e2e-home-anchor-copy.test.ts` 钉住。
 */
export const HOME_ENTRY_CARD_LABEL = "新建项目";

/** 新建项目对话框的标题（同一份词表的推荐词，落点见 `ProjectGate` / 新建对话框）。 */
const NEW_PROJECT_DIALOG_TITLE = "新建项目";

/** 首页那一屏的 locator（调用方在里面继续收窄，不要退回全页匹配）。 */
export function homeView(page: Page) {
  return page.locator(HOME_VIEW);
}

/** 首页项目区的「新建项目」入口（空态是动作按钮、有项目时是虚线卡，两处同名同作用）。 */
function homeEntry(page: Page) {
  return homeView(page).getByRole("button", { exact: true, name: HOME_ENTRY_CARD_LABEL });
}

/**
 * 等首页渲染完成（项目区的「新建项目」入口可见即算）。
 * 项目区三档（加载中骨架 / 读失败空态 / 正常）里只有后两档才有这枚入口，所以这一条
 * 同时把「骨架卡住了」与「读列表失败了」都判成红，而不是默默等下去（#5809 的口径）。
 */
export async function expectHomeReady(page: Page): Promise<void> {
  await expect(homeView(page)).toBeVisible();
  await expect(homeEntry(page)).toBeVisible();
}

/**
 * 从首页真正建出一个项目（ISSUE #4765 起「新建先命名」：点卡片只开对话框，
 * 必须填名字并点「创建项目」才会落库并进入项目页）。E2E 里凡是后面要判
 * 「已经在项目里」的，都走这里，别再只点卡片就等项目页出现。
 */
export async function createNamedProject(page: Page, name: string): Promise<void> {
  await expectHomeReady(page);
  await homeEntry(page).click();
  const dialog = page.getByRole("dialog").filter({ hasText: NEW_PROJECT_DIALOG_TITLE });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "项目名称（必填）" }).fill(name);
  await dialog.getByRole("button", { name: "创建项目" }).click();
  await expect(dialog).toBeHidden();
}

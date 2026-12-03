# 2026-12-03 视觉回归（VRT）在本仓的可行性：评估（#5843）

> 产出方式：#5843 下全托管处置本题（"评估「本地基线 + 只跑 `ui/**` 基元 stories」，先验证稳定性再决定接不接"）。
> 本文只做评估与建议，**不接任何门禁、不改 CI**；落地要单独立项。
> 证据基线：`master` @ `77c613d9`（#5837 之后）；本机 Windows + Chromium 1.64.1 +
> Storybook 10.6.4；`pnpm storybook:build` 实跑（2026-12-03）；Playwright 直连
> `storybook-static/iframe.html` 双轮截图实测（脚本 `.tmp/vrt-spike.mjs`，一次性，不入库）。

## 一句话结论

**值得接，但只能接「每族代表 40 张 + 每日档 + 基线由 runner 生成」这一窄形态**；
不要接 PR 档、不要接托管云、不要一上来就 367 张。理由在下面三条读数与三条风险里。

## 缺的是哪一层

现有十二条 UI 判据（间距挡位、调色板裸类、动效挡位、圆角、层级、基元…）读的都是**源码**：
类名对不对、数值在不在挡位。它们拦得住"写了离档值"，拦不住**"改了 token 值"**——
把 `--color-surface` 从 `#fafafa` 挪到 `#f5f5f5`、把圆角从 12 改成 14，所有判据照绿，
外观已经变了。像素级回归补的正是这一格。

## 三条方案

| 方案                                        | 依赖                                       | 单轮成本（实测/推算）                  | 判断                                                 |
| ------------------------------------------- | ------------------------------------------ | -------------------------------------- | ---------------------------------------------------- |
| **A. Playwright 直连 `iframe.html`**        | 已有 `playwright-core` + `storybook:build` | 构建 3 min + 1.35 s/张（实测）         | **推荐**：零新依赖、不碰 story 代码、可增量选 story  |
| **B. `@storybook/addon-vitest` 浏览器模式** | 新装 addon + vitest browser provider       | 与现有 539 个 story 的用例生命周期耦合 | 备选：能顺带跑 play/interaction，但引入第二套 runner |
| **C. Chromatic / 云端 VRT**                 | 账号 + 上传产物                            | 免本地基线维护                         | **不接**：设计稿与截图出境，与"本机单用户"的定位冲突 |

A 的形态：`storybook:build` → 静态服务器 → 对 `index.json` 里选中的 `ui-*` story 逐张
`page.screenshot()` → 与仓库内基线逐字节比对。没有像素容差、没有抗锯齿近似 —— 全等或不等。

## 实测读数

- `pnpm storybook:build`：成功，约 3 分钟；`index.json` **539 个 story**（`ui/**` 367，
  其余分布为 `Studio` / `Workshop` / `Settings` / `MessageCenter`）。
- 8 个 `ui-*` story（accordion ×4、alert ×4）连跑两轮：**8/8 逐字节一致**，
  平均 **1.35 秒/张**（首张 1.9 s 含冷启），单张产物 4–25 KB。
- 推算：367 张 ≈ 8 min/轮；40 张 ≈ 1 min/轮；加构建约 4 min ⇒ 每日档可接受，
  PR 档不可接受（本仓 PR 档本来就不跑 E2E，口径见规范 §11.3.1）。

## 三条风险与对策

1. **跨平台字体与抗锯齿不同** —— 基线只在生成它的那台机器上有效。对策：基线**必须**
   由 CI runner（Linux 镜像）跑出来再提交，本机生成的基线一律不算；单平台起步，
   跨平台比较属于后续问题。
2. **双主题会翻倍** —— 本期只跑 light。dark 需要先确认 `.dark` 下的 token 已在
   `design-md-contract-sync` 与对比度用例里守住，再加第二遍截图，不做首期。
3. **基线体积与更新纪律** —— 40 张约 0.2–1 MB，可接受；367 张 3–5 MB，会让每次
   token 调整都产生几十张二进制 diff。对策：范围锁死 40 张、`--update` 只在
   "确认外观变化是预期的"那一次提交里跑，并在 PR 描述里贴 diff 图。

## 决策门（满足全部才接）

- 基线由 CI runner 生成，且同一次运行内两轮**逐字节一致率 100%**（本地实测 8/8，
  CI 需复验）；
- 单轮（含构建）≤ 5 分钟，且只在每日档或按需档跑，不进 PR 档；
- 范围锁在 `ui/**` 每族代表 1–2 个 story（约 40 张），`Studio` / `Workshop` 的组合页不接
  （它们的数据依赖 storybook 的 mock 源，形状变化比样式变化多）；
- `--update` 有且只有一个入口，且更新时必须贴出前后图。

任一条不满足 ⇒ 维持现状（不做 VRT），不降级成"带容差的近似比对"——那种比对
在 token 微调时全绿、在真回归时也绿，等于没有。

## 首期建议范围（若决策门通过）

1. `scripts/devtools/vrt.mjs`：`--capture` / `--compare` / `--update` 三个动作，
   story 清单来自 `scripts/devtools/.vrt-stories.json`（40 条显式 id，不做通配）。
2. 基线目录 `tests/visual-baseline/<storyId>.png`，只在 runner 上更新。
3. CI 接在每日档末尾，失败产出 `report.json` + 差异图 artifact，不阻断 PR。
4. 首期完成后写进 `docs/DESIGN.md` 的「改外观时该跑什么」与 `design-review` SKILL 的收尾清单。

## 实施进展

**#5856 已接第一步（复验件，不含基线）**：`scripts/devtools/vrt.mjs` 的 `--stability`
（两轮只比两轮之间）、`scripts/devtools/.vrt-stories.json`（12 条显式 story）、
`.github/workflows/vrt-stability.yml`（`paths` 只含 VRT 三份，**不是门禁**）。
本机 Windows 读数 12/12 逐字节一致、1.0–1.3 s/张；**runner 侧读数待该 workflow 跑出后回写本节**
—— 决策门第一条以 runner 的读数为准，本机的不算（风险 1）。

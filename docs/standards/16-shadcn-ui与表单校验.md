## 16. shadcn/ui 与表单校验（Form + Zod）

> 本章目标：明确 shadcn/ui 在本项目的定位与分工边界，并给出表单方案的**推荐实现与备选评判**。
> 配套脚本/钩子：`.githooks/pre-commit`（结构检查，见 §12.6/§12.8 的 kebab 硬规则）。

> **占位符约定**：本文中 `{{...}}` 形式的占位符代表文档引用的真实值（如可执行文件名、地址、端口），
> 真实值由 `pnpm doc:check` 运行时从源码/配置动态提取并核对。占位符语义见
> [`docs/reference-facts.md`](../reference-facts.md)。改动上游源码后可运行
> `pnpm doc:check` 检查本文是否有值未同步。

### 16.1 定位：ui/ 是你"拥有"的组件库，不是 npm 依赖

shadcn 的本质是**把组件源码复制进仓库**，而非引入一个版本锁死的 npm 包。因此：

- `src/components/ui/*` 就是项目自有代码，可以（也应该）被阅读和按需改造。
- 由工具按需生成：优先用项目已钉版本的 `pnpm exec shadcn add <comp>`（`package.json` 的 `devDependencies.shadcn`，与 `components.json` 同仓维护，避免 `dlx @latest` 漂版本）；未装依赖的临时环境才用 `pnpm dlx shadcn@latest add <comp>`。

##### 16.1.1 `shadcn` 在 `devDependencies`：CLI 与运行时代码的分界（ISSUE #1803）

`shadcn` 是个 **CLI**：`src` 里零处 import 它，`components.json` 才是它的配置，它生成的
组件源码直接进 `src/components/ui/**`（那才是运行时依赖的东西）。所以它归
`devDependencies` —— 与 `drizzle-kit`、`oxlint`、`shadcn-registry` 那套同族。

**收益是语义准确，不是体积**：本仓是桌面应用、打包时 `dependencies` 与
`devDependencies` **不做区分**（`build-desktop.mjs` 整树解引用拷贝 `.next/standalone`），
所以挪它不省一个字节分发体积。**别把它说成体积优化**。

**为什么不为这条立机器判据**：「某个包是 CLI 还是运行时库」不是能可靠静态判定的性质 ——
启发式（有没有 `bin`、有没有被 import）在两头上都会误报：`eslint`、`prettier` 有 `bin`
却也可能被代码 import；`@types/*` 无 `bin` 却纯属开发期。一份会误报的清单，下场是被整条
忽略（§12.13 同源口径），所以这条**只作口径、不加扫描器** —— 新增依赖时由评审按
「`src` 里 import 不 import 它」当场判（§13.1 自查清单「新增依赖」那条）。

- 生成到 `src/components/ui/`，**文件名 kebab-case**（强制规则见 §12.6/§12.8，旧 PascalCase 已归一化）。
- 风格为 `base-nova`（`components.json`），底层是 **`@base-ui/react`**：生成的组件是 **base-ui 版**，不要混用 radix 版 shadcn。

### 16.2 分工原则：工具建界面，前端只写逻辑

```
ui/（工具生成，界面源码）        ← 尽量不碰
   ├─ button.tsx / dialog.tsx / input.tsx / form.tsx ...
业务代码（你写）
   ├─ src/app/(main)/...        页面 + 组合
   └─ src/components/<feature>/  feature 组件 + 组合 + 业务逻辑
```

- **ui/ 原语 = 界面源码**，归工具/AI 生成与维护；业务代码只 `import` 并组合它们，写业务逻辑（状态、数据、事件、校验）。
- **尽量不要手改 ui/**：
  - 改样式/行为：优先在使用处以 `className` 覆盖，或扩展 `cva` 变体（仅当确属通用变体时）。
  - 上游更新：`shadcn add <comp>` 可覆盖重生成（会覆盖本地改动）——因此保持 `ui/` 干净、把定制收敛到使用处，是长期低成本的关键。
- 别名（见 `tsconfig.json` / `components.json`）：`~/components/ui`、`~/components`、`~/lib/utils`（`cn`）。**统一用 `~` 前缀**（`@/` 非本仓库约定）。

#### 16.2.1 落地范式：controller hook + 纯展示视图

> 2026-09-02：以 `components/workshop/WorkshopPipeline.tsx`（原 1017 行 UI+逻辑混合体）为样板确立。
> 新页面与大型组件照此拆——目标是**逻辑可单测、界面可由工具重生成**。

四层职责（同一 feature 目录内）：

| 层       | 位置 / 命名                                        | 职责                                                          | 禁止                   |
| -------- | -------------------------------------------------- | ------------------------------------------------------------- | ---------------------- |
| ① 纯配置 | `<feature>/stage-config.ts`（kebab，`.ts`）        | 常量 + 派生展示数据（完成度、文案、网格）的**纯函数**         | React、副作用、DOM     |
| ② 逻辑   | `<feature>/hooks/use-<feature>.ts`（kebab，`.ts`） | state、持久化、拉取、生成流程、派生进度；返回 controller 对象 | `alert` / 直接操作 DOM |
| ③ 视图   | `<feature>/<Name>.tsx`（PascalCase）               | 只收 props + 组合 `ui/` 原语渲染，事件上抛                    | 自发请求、自算业务规则 |
| ④ 容器   | `<feature>/<Feature>.tsx`                          | 取 controller → 传给视图 → 挂弹层                             | 任何业务规则           |

要点：

- **controller 是唯一数据出入口**：`<WorkshopStageBody controller={controller} />`
  优于 30+ props 透传；视图仍是纯展示，只是整体消费 controller。
- **失败/阻断不走 `alert`**：逻辑层产出 `notice` 文案 + `dismissNotice`，由视图渲染提示条；
  `console.error` 照常保留，满足硬规则「失败路径必须有日志 + 用户可见出口」。
- **原生控件一律换 shadcn 原语**：`<button>` → `Button`、`<select>` → `Select`、
  `<textarea>` → `Textarea`；项目自有视觉 token（`bg-surface` / `text-ink` / `bg-primary/12`）
  在使用处以 `className` 覆盖（即 §16.2 允许的覆盖方式）。
- **base-ui 差异**：`Select` 的 `onValueChange` 签名为 `(value: string | null, details) => void`，
  业务侧用空串表达「未选」时需 `value ?? ""` 收敛。
- **顶层不建 `hooks` 目录**（`src/` 直下，§12.5）：feature 私有 hook 放 `<feature>/hooks/`，
  跨功能复用的就近放 `lib/`。

#### 16.2.2 已落地案例

> 落地顺序：① `components/workshop/WorkshopPipeline.tsx`（见 §16.2.1 开头）、
> ② `workflow-library/WorkflowLibraryDetail`、③ `shared/DynamicWorkflowForm`、
> ④ `workshop/ApiChannelSettings`、⑤ `studio/history/*`、
> ⑥ `studio/project-canvas/MaterialLibraryPanel`。
> 后续（2026-09-04）：⑦ `workflow-library/WorkflowLibrary`、
> ⑧ `app/(main)/settings`（页面级容器：page.tsx 只剩三个早退分支，
> 视图 `SettingsPageView.tsx` + 逻辑 `hooks/use-settings-page.ts`）。
> **全库分批推进计划与棘轮护栏见
> [第 17 章 UI 与逻辑分离](17-UI与逻辑分离.md)**，其中 §17.5–§17.7 记录了
> 每一批的拆分手法与踩到的坑。

**`workflow-library/WorkflowLibraryDetail`（原 399 行）**

| 层     | 产物                                                                                                  | 内容                                                  |
| ------ | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| ① 配置 | `workflow-library-detail-config.ts`                                                                   | 页签定义、props 契约、IO 归一化、源数据派生           |
| ② 逻辑 | `hooks/use-workflow-library-detail.ts`                                                                | 详情查询、格式/同步标志派生、页签与弹层状态、动作包装 |
| ③ 视图 | `WorkflowLibraryDetailView.tsx` + `sections/DetailHeader.tsx`、`DetailBody.tsx`、`DetailControls.tsx` | 纯展示，动作经 `controller.actions` 上抛              |
| ④ 容器 | `WorkflowLibraryDetail.tsx`                                                                           | 取 controller → 传视图，仅 ~20 行                     |

**`shared/DynamicWorkflowForm`（原 958 行 UI + 逻辑混合体）**

| 层     | 产物                                                                               | 内容                                       |
| ------ | ---------------------------------------------------------------------------------- | ------------------------------------------ |
| ① 配置 | `dynamic-workflow-form-config.ts`                                                  | 对外 props 契约、数值行判定、类型徽章回退  |
| ② 逻辑 | `hooks/use-dynamic-workflow-form.ts`                                               | IO 切分/分组、行拖拽手势、图片上传、值写入 |
| ③ 视图 | `DynamicWorkflowFormView.tsx` + `sections/WidgetInputRow.tsx`、`WidgetControl.tsx` | 纯展示，事件全部上抛                       |
| ④ 容器 | `DynamicWorkflowForm.tsx`                                                          | 取 controller → 传视图，仅 ~45 行          |

两条共同要点：

- **容器对外 API 保持不变**（props / default 导出 / 类型名），消费方零改动：
  WorkflowLibraryDetail 只有 1 处消费方；DynamicWorkflowForm 有 5 处，靠 barrel
  `index.tsx` 原样导出兜住 ——"内部重构不影响调用方"全靠这一层。
- **hook 内不做 early return**：空态 / loading 交给视图判断，保证 hooks 顺序稳定
  （WorkflowLibraryDetail 的「未选中工作流」空态即走这条）。

### 16.2 UI 基元与浮层规范（拆出分篇）

- 基元复用、混合形态台账与「自实现」棘轮 → [UI 基元复用与治理](ui-primitive-reuse-rules.md)
- 故事覆盖率、数据依赖与注入层 → [UI 故事与注入层治理](ui-storybook-governance.md)
- 浮层层级与 z-index 刻度表 → [UI 浮层层级与 z-index 刻度](ui-overlay-z-index.md)
- 原 §16.2.4 的逐条台账复查明细（历史流水）已从规范正文剥离，需要追溯时查 git 历史。

### 16.3 新增一个组件的标准动作

```bash
# 优先用项目已钉版本（devDependencies.shadcn）：
pnpm exec shadcn add dialog form input select
# 未装依赖的临时环境才用 dlx（注意 @latest 会漂版本）：
pnpm dlx shadcn@latest add dialog form input select
```

- 生成后校验：文件名 kebab；导入路径用 `~/components/ui/<name>`。
- shadcn CLI 默认写 `@/` 别名（`components.json` 的 alias 是 `~/`，CLI 生成的
  组件仍可能带 `@/`）；本仓库用 `~`，生成后**顺手把 `@/` 改成 `~/`**，
  保持 `~/components/ui/<name>` 一致。这条不再靠人记：`scripts/gates/check-import-alias.cjs`（R13，见 [12 §12.8.0](code-org-import-graph-and-hygiene.md#1280-import-别名只有一种机器强制)）
  会在提交阶段拦下 —— 而 `ui/` 是「工具生成、尽量不手改」的目录，正是漂移的高发区。
- 不要从 radix 版 shadcn 仓库复制组件；遇到缺失原语用 `shadcn add` 生成 base-ui 版。

### 16.4 表单方案：shadcn Form + react-hook-form + Zod（schema 驱动 + 自动校验）

#### 现状核对（2026-09-02）

| 所需                             | 状态               |
| -------------------------------- | ------------------ |
| `zod`（schema）                  | ✅ 已具备 `zod@^4` |
| `@base-ui/react`                 | ✅ 已具备          |
| `react-hook-form`                | ❌ 缺失            |
| `@hookform/resolvers`            | ❌ 缺失            |
| `src/components/ui/form-rhf.tsx` | ❌ 未生成          |

#### 一次性启用（注意 registry 阻塞）

> 本仓库 `components.json.registries` 当前为空。shadcn 4.x 采用 registry 模型，裸 `shadcn add form` 会**静默不生成**（仅打印 "Checking registry" 后退出）。这是 registry 配置问题，不是方案问题。

启用步骤：

1. 确认/配置团队 shadcn registry（或临时用 `shadcn add @shadcn/form`）。生成产物为 **base-nova / base-ui 版** `src/components/ui/form-rhf.tsx`——底层 `@base-ui/react` 已导出 `Form`（`onFormSubmit(formValues)`、`validationMode`）与 `Field` 原语，shadcn 的 `form.tsx` 即 RHF `Controller` + base-ui `Field` 的封装。
   ⚠️ 这句讲的是**库里有什么**，不是**本仓用了什么**：复算入口是 `node_modules/@base-ui/react/form/Form.d.ts`（`onFormSubmit` 与 `validationMode` 都在里面）与同级的 `field/` 目录。而**本仓那份 `form-rhf.tsx` 一个都没用** —— 它的全部 import 只有 `react`、`react-hook-form`、`cn`、`~/components/ui/label`。把这句读成「form-rhf 的底层是 base-ui」就会在文件里找不到 base-ui 的 import（下面第 3 条同批订正）。
2. 安装运行时依赖（若 `shadcn add` 未自动装）：
   ```bash
   pnpm add react-hook-form @hookform/resolvers
   ```
3. 校验：`src/components/ui/form-rhf.tsx` 存在，且**没有引入 `@radix-ui/*`**（它只用 `react-hook-form` + 项目 `Label` + `cn`；base-ui 并不在这条链上）。

> 当前状态（2026-09-02，已补齐）：`zod@4` ✅；`react-hook-form@7.87` ✅；`@hookform/resolvers@5.9.1` ✅；`src/components/ui/form-rhf.tsx` 已生成（base-ui 兼容：RHF `Controller` + 项目 `Label`，`FormControl` 用 `cloneElement` 透传 `id`/`aria-*`，未引入 radix 依赖）。开箱即用。
> ⚠️ 那三个版本号是**那一天那次核对的读数**（`react-hook-form` 现在钉在更高的 patch 上），别当现值引用 —— 现值一律取 `package.json`，一条命令的复算法见 15 §15.1。
> ⚠️ 这句里的「已补齐 / 开箱即用」说的是**这份绑定层可用**，不是「RHF 已接进业务」：`ui/form-rhf.tsx` 的模块头自己就登记着「当前 src 内 **0 消费点**，为将来预留」，而「不接入 RHF、字段级校验住 `src/lib/<domain>/*-schema.ts`」是 16 §16.2.3 记的决策（不接入 RHF）。上面第 3 条那句「import 来自 `@base-ui/react`（非 `@radix-ui/*`）」**两头都不成立**：那份文件全部 import 只有 `react`、`react-hook-form`、`~/lib/utils` 的 `cn`、`~/components/ui/label`（原生 `<label>` 的薄封装），既没有 `@radix-ui/*`，也没有任何 `@base-ui/react` —— 照那句话去文件里找 base-ui 的 import 会一无所获，而它想表达的「没有把 radix 那套拉回来」这一半是对的。

#### 最小范式（schema 驱动 + 自动校验）

```tsx
"use client";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "~/components/ui/form-rhf";
import { Input } from "~/components/ui/input";
import { Button } from "~/components/ui/button";

// 1) schema 单一真相源
const schema = z.object({
  email: z.email("邮箱格式不正确"),
  password: z.string().min(8, "至少 8 位"),
});
type LoginValues = z.infer<typeof schema>; // 前后端共用此类型

export function LoginForm() {
  const form = useForm<LoginValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: "", password: "" },
    mode: "onBlur", // 校验时机：失焦校验，可改 onChange/onsubmit
  });
  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit((v) => submit(v))} className="grid gap-3">
        <FormField
          control={form.control}
          name="email"
          render={({ field }) => (
            <FormItem>
              <FormLabel>邮箱</FormLabel>
              <FormControl>
                <Input {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        {/* password 同理 */}
        <Button type="submit" disabled={form.formState.isSubmitting}>
          登录
        </Button>
      </form>
    </Form>
  );
}
```

- 校验时机：`mode` 默认 `onSubmit`；交互场景用 `onBlur` / `onChange`。
- **服务端复用同一 `schema`**（`z.infer` 出类型）→ 前后端类型一致，杜绝漂移。
- 错误信息集中在 `schema` 的第二个参数；文案与规则绑定，改动只在一处。

### 16.5 方案评判与备选（请给出结论）

| 方案                                | 类型安全                   | 性能                   | 与 shadcn 集成                         | 本项目适配               |
| ----------------------------------- | -------------------------- | ---------------------- | -------------------------------------- | ------------------------ |
| **RHF + Zod + shadcn Form**（推荐） | 良（`z.infer`）            | 优（非受控，少重渲染） | 官方范式，`form.tsx` 已对 base-ui 适配 | ✅ 最契合                |
| TanStack Form                       | 极佳（编译期推断、无 ref） | 优                     | 需手动接 shadcn                        | 可选，追求极致类型时评估 |
| 受控 + `zod.safeParse`              | 良                         | 差（每次按键重渲染）   | 无                                     | 仅极简小表单             |
| Conform                             | 良                         | 优（渐进增强）         | RSC 向                                 | 本客户端重 SPA 不太契合  |

**结论**：本项目（Next 16 + React 19 + `@base-ui/react` + shadcn `base-nova`）采用 **react-hook-form + Zod + shadcn Form** 为最佳默认：

- shadcn 官方范式，`form.tsx` 已对 base-ui 适配，开箱即用；
- 非受控、校验与 UI 解耦、生态最大、文档最全；
- 与既有 `zod@4` 无缝衔接，schema 同时驱动前后端类型。

### 16.6 团队 Registry（本地，base-ui 兼容）

> 没有公共 shadcn registry，团队自建本地 registry，供 `shadcn add @comfy-app-t3/<comp>` 使用。

#### 目录（本地，独立于项目仓库）

```
<registry 目录>/
├── index.json            ← 注册表索引（= r/registry.json）
├── r/
│   ├── registry.json     ← 索引副本（shadcn list 需要）
│   ├── form.json         ← 各组件 manifest（含内联源码 content）
│   ├── button.json
│   ├── input.json
│   ├── label.json
│   ├── textarea.json
│   ├── select.json
│   └── switch.json
├── serve.mjs             ← 本地静态服务（Node，修复 Windows 路径）
└── gen.mjs              ← 批量生成器：从 src/components/ui/*.tsx 抽依赖并写 r/<name>.json
```

`index.json` + `r/registry.json` 已登记并内联全部 28 个 `ui/` 组件源码（base-ui 版）。

#### 启动本地服务（必须，shadcn CLI 不支持 `file://`）

双击 `tools\shadcn-registry\start-shadcn-registry.ps1`（或手动）：

```bash
node <registry 目录>/serve.mjs {{registry.port}}
# → http://127.0.0.1:{{registry.port}}   （前台运行；关掉终端即停；端口占用会提示已在运行）
```

#### 项目侧注册（`components.json` 已配）

```json
"registries": {
  "@comfy-app-t3": "http://127.0.0.1:{{registry.port}}/r/{name}.json"
}
```

#### 使用

```bash
# 列出团队组件
pnpm exec shadcn list @comfy-app-t3
# 查看单个组件 manifest
pnpm exec shadcn view @comfy-app-t3/form
# 安装（生成的 base-ui 版会写入 src/components/ui/）
shadcn add @comfy-app-t3/form @comfy-app-t3/select
```

#### 新增/更新一个团队组件

- **批量（推荐）**：改完 `src/components/ui/*.tsx` 后跑 `node <registry 目录>/gen.mjs`，自动抽依赖、写 `r/<name>.json`、重建 `index.json` + `r/registry.json`（已存在的 manifest 不会被覆盖，保留手调内容）。
- **手动**：复制源码到 `r/<name>.json` 的 `files[].content`（`target` 指定落地 `src/components/ui/<name>.tsx`），并在 `index.json` + `r/registry.json` 的 `items` 登记 `name`/`type: registry:ui`/`title`/`description`/`dependencies`/`registryDependencies`。
- 服务已在跑则立即生效，无需重启。

> 注意：`components.json` 指向的是本地 dev 服务 `127.0.0.1:{{registry.port}}`，仅本机/团队内网可用；若要对外共享，把 `registry/` 推到任意可 HTTP 访问的位置并改 URL 即可。

**何时换 TanStack Form**：当表单出现"超复杂动态字段 + 极致类型推导"需求（如字段级条件联动、嵌套数组的严格推断），TanStack Form 的 headless + 编译期类型推断更省心（无 `Controller`/`ref` 心智负担）。其余情况保持 RHF + Zod。

### 16.6.1 base-ui 注意事项

- 所有 shadcn 组件须为 **base-ui 版**（风格 `base-nova`）。
- 若 `shadcn add form` 生成的 `form.tsx` 误引 `@radix-ui/*`，改回 `@base-ui/react` 对应导出（Label/Form 原语）。
- 不要从 radix 版 shadcn 复制组件进 `ui/`。

### 16.7 不碰 ui/ 的硬规则（与 §12 一致）

- 文件名 kebab（R1(ui) 硬规则，提交即卡）。
- 不手工编辑 `ui/` 内组件源码；界面变更通过 `shadcn add` 重生成，或在使用处以 `className` 覆盖。
- 业务表单/页面放在 `src/components/<feature>/`、`src/app/`，只 `import ~/components/ui/*`。
- 新增原语一律走 `shadcn add`，不要把整段 UI 逻辑写进 `ui/`。
- **新增视图代码前先查 `ui/` 有没有现成基元**（§16.2.3 的棘轮会在提交阶段拦下
  手写 `<button>` / 自建 portal / 自写 spinner）。需要覆盖样式就在使用处以
  `className` 覆盖或扩展 `cva` 变体，**不要**在原地另起一份实现。

**`ui/` 基元登记**（`scripts/gates/.ui-primitive-registry.json`）：两列 —— `shadcn` 是
shadcn 官方 registry 里的原件（本仓在官方版上加过定的那些仍归这一列），`local` 是本项目自写的
基元 / 钩子 / UI 控件总览页组件。`ui/` 下每个 `.ts` / `.tsx`（不含 `.test` / `.stories`）都必须
落在两列之一，登记 ⇄ 磁盘**双向一致**由 `tests/ui-primitive-registry.test.ts` 判（登记过期 =
排除规则静默失效、漏登记 = 悄悄多出一份没人认领的文件）。它还是重复候选清单的判定输入：
`pnpm code:dup-candidates` 按 `shadcn` 列排除原件之间的天然相似（口径见 §12.18 与
`scripts/gates/check-code-duplication.cjs`）。

### 16.8 `ui/` 本地改动台账（覆盖前必读）

`ui/` 是**工具生成目录**（§16.7：不手工编辑、界面变更靠 `shadcn add` 重生成）。
但本仓库确实在 8 个基元上做过**有意改动**，而"哪些文件不能被覆盖"此前没有任何地方
记着，只能靠人事先记得。实测代价（2026-09-22 用 `--dry-run` 量的）：`shadcn add
command` 会覆盖 `button` / `input` / `textarea` / `dialog` 四个文件 —— 其中
`button.tsx` 与 `dialog.tsx` 的定制一旦被冲掉，前者让全库 40 多个文件里的
`variant="danger"` 一类调用**编译不过**，后者让浮层不再让出标题行（`check-title-bar-clearance`
当场红）；它还会顺手引入新依赖 `cmdk`。

**口径两条**：

1. **与官方版有语义差异的文件**：文件头带一行标记
   `/* ui-customized: … */`（`"use client"` 文件放在指令行之后，其余放第一行），
   并在下表登记。判据 `scripts/gates/check-ui-customizations.cjs`（**标记 ⟺ 台账**，双向
   一致，零网络，已挂 pre-commit）——只登记不标记、或只标记不登记，提交即卡。
2. **只在 import 别名（`~/lib/utils` 那层 `cn` 间接）、class 串顺序、注释中文化上
   与官方不同的文件**：不登记、不带标记。覆盖它们不丢行为，可以当官方原版用
   （实测属于这一档的：`accordion` / `avatar` / `badge` / `card` / `input` /
   `label` / `progress` / `scroll-area` / `separator` / `skeleton` / `slider` /
   `sonner` / `switch` / `tabs` / `textarea`）。

**`className` 的位置是这张表里最容易被冲掉的一条**（ISSUE #6230）：`Button` 现在写成
`cn(buttonVariants({ variant, size, className }))` —— `className` 是 `cva()` 的最后一个实参，
合并序列里**排在基串 / 变体 / 尺寸之后**，同组时赢的是调用处。改回
`cn(className, buttonVariants(…))` 会让视图层几十处 `text-2xs` / `px-2` 一类覆盖整片失效
（读代码以为写了，渲染出来是基元那一档）。这条有判据：`check-cn-lost-classes.cjs`
（§16.2.3.3），顺序被改反时它当场亮。

**覆盖前的标准动作**（三步，别跳）：

```bash
pnpm exec shadcn add <name> --dry-run -y          # ① Files 里的 overwrite 是否命中下表
pnpm exec shadcn add <name> --diff src/components/ui/<file>.tsx   # ② 看具体差异
# ③ 命中下表：不要直接 add —— 用 --view 只取需要的新文件；确实要覆盖就先照「覆盖后怎么补」一列补回并恢复标记
```

| 文件                  | 本仓库的定制                                                                                                                                                                                                                                                                                   | 为什么                                                                                                                                                                                                                                                                                                                                                                                                                                 | 覆盖后怎么补                                                                                                                                                                                                                                                                        |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `button.tsx`          | 官方版 + 9 个语义色变体（`primary` / `danger` / `success` / `warning` / `info` 软底，以及 4 个 `*-solid`）+ `ButtonLink`                                                                                                                                                                       | P1 按钮棘轮把全库手写 `<button>` 收口到基元后，「语义角色」需要一个变体出口（§3.6.2 取角色不取色名）；`ButtonLink` 是 base-ui Button 没有 `asChild` 的补偿                                                                                                                                                                                                                                                                             | 把 9 个变体与 `ButtonLink` 加回 `cva` 与导出，并恢复标记；**`className` 仍必须是 `cva({…})` 的最后一个实参**（顺序反了调用处的覆盖整片失效，见 §16.2.3.3 的判据）                                                                                                                   |
| `dialog.tsx`          | backdrop 收敛到 `dialogBackdropClass()`；新增 `popupClassName`；去掉 `sm:max-w-sm`；层级走刻度表的 `z-modal`                                                                                                                                                                                   | ① 浮层必须让出标题行（ISSUE #310）；② `sm:max-w-sm` 让「加宽」按钮按了没反应（ISSUE #720）；③ 层级走刻度表（§16.2.5）                                                                                                                                                                                                                                                                                                                  | 四处改动逐条加回（`dialog-overlay.ts` 与本文件的 import 是连着的）                                                                                                                                                                                                                  |
| `sheet.tsx`           | backdrop 走 `dialogBackdropClass()`；层级 `z-modal`                                                                                                                                                                                                                                            | 同 `dialog` 的 ①③（遮罩由两处收敛到一份）                                                                                                                                                                                                                                                                                                                                                                                              | 加回 `dialogBackdropClass()` 与层级档                                                                                                                                                                                                                                               |
| `alert.tsx`           | 官方版 + 4 个语义色变体（`warning` / `info` / `success` / `danger`）                                                                                                                                                                                                                           | 与 `button` 同源的软底语义色，通知块需要按严重度上色（`8189c8d0`）                                                                                                                                                                                                                                                                                                                                                                     | 加回 4 个变体                                                                                                                                                                                                                                                                       |
| `dropdown-menu.tsx`   | 层级走刻度表的 `z-popup`；`Positioner` 传 `collisionBoundary`（锚定浮层让出标题行，ISSUE #1377）                                                                                                                                                                                               | 浮层层级收成一张刻度表（`ee0abfd8`）                                                                                                                                                                                                                                                                                                                                                                                                   | 把 `z-50` 一族换成刻度表档位                                                                                                                                                                                                                                                        |
| `popover.tsx`         | 层级 `z-popup` + 两态化（深底压浅字）；`Positioner` 传 `collisionBoundary`（锚定浮层让出标题行，ISSUE #1377）；Popup 加 `max-h-(--available-height)` + 纵向滚动（浮层不超出视口，ISSUE #4188）                                                                                                 | 同上；下拉/浮层在两套主题下的对比度（`56ff17a7`）；限高用定位器算出的真实可用空间，写死整屏比例在触发点靠下时照样溢出（ISSUE #4188）                                                                                                                                                                                                                                                                                                   | 加回层级档与对比度类；补回 `max-h-(--available-height)` 与纵向滚动                                                                                                                                                                                                                  |
| `select.tsx`          | 层级 `z-popup` + 下拉归位 / 选中项对比度；`Positioner` 传 `collisionBoundary`（锚定浮层让出标题行，ISSUE #1377）                                                                                                                                                                               | 同上（`d73e4f4a` / `4ca5fae3`）                                                                                                                                                                                                                                                                                                                                                                                                        | 加回层级档与定位/对比度修正                                                                                                                                                                                                                                                         |
| `tooltip.tsx`         | 层级 `z-popup`；`TooltipProvider` 的 `delay` 默认 **300**；`TooltipContent` 的 `collisionPadding` 默认 **12**（可被调用处覆盖）+ 浮层加 `break-words`；`Positioner` 传 `collisionBoundary`（锚定浮层让出标题行，ISSUE #1377）；Popup 加 `max-h-(--available-height)` + 纵向滚动（ISSUE #4188） | 层级同上；`delay` 定档 300 是给 P82 出口 `hint.tsx` 那批调用点留节奏 —— 原生 `title=` 本来就是延迟出现，落在 0 会让划过工具条时浮层连弹（Base UI 给 trigger 的默认值是 600）。`collisionPadding` 把基元默认的 **5px** 抬到 12：贴边控件（右上角 / 右下角那批工具条按钮）上的气泡右边缘会紧贴窗口边（实测 1435/1440），窗口边框与内阴影正好压住最后几个像素，长文案读起来像「被屏幕裁掉了」—— 定位没错，是**夹得太靠边**（ISSUE #1295） | 把 `z-50` 换成刻度表档位；`delay` 默认值补回 300；`collisionPadding` 默认值补回 12（含 `TOOLTIP_COLLISION_PADDING` 常量与 `break-words`）；补回 `collisionBoundary={boundary ?? undefined}`（`boundary` 取自 `useOverlayBoundary()`）；补回 `max-h-(--available-height)` 与纵向滚动 |
| `context-menu.tsx`    | `Positioner` 传 `collisionBoundary`（锚定浮层让出标题行，ISSUE #1377）                                                                                                                                                                                                                         | 锚定浮层的让位写不出固定的 `top-*`（位置由锚点决定），只能表达成「参与定位计算的可用区域不把标题行算进来」。漏了的表现：Base UI 的 `flip` 只对**视口**判溢出，气泡在 TopBar 那一排（y≈46）往上摆时顶部落在 y≈14，视口内绰绰有余 → 不翻转；而标题行 `z-chrome`(2000) 比气泡 `z-popup`(100) 高一个数量级 → 气泡上半截被盖掉，用户只看到一条白边加一个箭头。**不能靠抬气泡层级修**：那会吃掉页签与窗口按钮的可点区域（§16.2.5 判据 4）。  | 补回 `collisionBoundary={boundary ?? undefined}`（`boundary` 取自 `~/components/ui/use-overlay-boundary` 的 `useOverlayBoundary()`）                                                                                                                                                |
| `hover-card.tsx`      | `Positioner` 传 `collisionBoundary`（锚定浮层让出标题行，ISSUE #1377）；Popup 加 `max-h-(--available-height)` + 纵向滚动（ISSUE #4188）                                                                                                                                                        | 锚定浮层的让位写不出固定的 `top-*`（位置由锚点决定），只能表达成「参与定位计算的可用区域不把标题行算进来」。漏了的表现：Base UI 的 `flip` 只对**视口**判溢出，气泡在 TopBar 那一排（y≈46）往上摆时顶部落在 y≈14，视口内绰绰有余 → 不翻转；而标题行 `z-chrome`(2000) 比气泡 `z-popup`(100) 高一个数量级 → 气泡上半截被盖掉，用户只看到一条白边加一个箭头。**不能靠抬气泡层级修**：那会吃掉页签与窗口按钮的可点区域（§16.2.5 判据 4）。  | 补回 `collisionBoundary={boundary ?? undefined}`（`boundary` 取自 `~/components/ui/use-overlay-boundary` 的 `useOverlayBoundary()`）；补回 `max-h-(--available-height)` 与纵向滚动                                                                                                  |
| `navigation-menu.tsx` | `Positioner` 传 `collisionBoundary`（锚定浮层让出标题行，ISSUE #1377）                                                                                                                                                                                                                         | 锚定浮层的让位写不出固定的 `top-*`（位置由锚点决定），只能表达成「参与定位计算的可用区域不把标题行算进来」。漏了的表现：Base UI 的 `flip` 只对**视口**判溢出，气泡在 TopBar 那一排（y≈46）往上摆时顶部落在 y≈14，视口内绰绰有余 → 不翻转；而标题行 `z-chrome`(2000) 比气泡 `z-popup`(100) 高一个数量级 → 气泡上半截被盖掉，用户只看到一条白边加一个箭头。**不能靠抬气泡层级修**：那会吃掉页签与窗口按钮的可点区域（§16.2.5 判据 4）。  | 补回 `collisionBoundary={boundary ?? undefined}`（`boundary` 取自 `~/components/ui/use-overlay-boundary` 的 `useOverlayBoundary()`）                                                                                                                                                |
| `select-menu.tsx`     | `Positioner` 传 `collisionBoundary`（锚定浮层让出标题行，ISSUE #1377）；Content 限高改 `max-h-(--available-height)`（ISSUE #4188）                                                                                                                                                             | 锚定浮层的让位写不出固定的 `top-*`（位置由锚点决定），只能表达成「参与定位计算的可用区域不把标题行算进来」。漏了的表现：Base UI 的 `flip` 只对**视口**判溢出，气泡在 TopBar 那一排（y≈46）往上摆时顶部落在 y≈14，视口内绰绰有余 → 不翻转；而标题行 `z-chrome`(2000) 比气泡 `z-popup`(100) 高一个数量级 → 气泡上半截被盖掉，用户只看到一条白边加一个箭头。**不能靠抬气泡层级修**：那会吃掉页签与窗口按钮的可点区域（§16.2.5 判据 4）。  | 补回 `collisionBoundary={boundary ?? undefined}`（`boundary` 取自 `~/components/ui/use-overlay-boundary` 的 `useOverlayBoundary()`）；补回 `max-h-(--available-height)`                                                                                                             |
| `toggle-group.tsx`    | `ToggleGroupItem` 的选中档补 `data-pressed:ring-1 ring-primary/45` + `font-semibold` + `z-10`                                                                                                                                                                                                  | 官方版只给 `bg-muted`，而 `toggleVariants()` 的**悬停档与选中档是同一个值** —— 划过未选中项时它立刻长得像「当前选中」，分段控件等于没有选中态。补的描边/字重基元不在 pressed 上设，不与悬停撞；`z-10` 保证 spacing=0 时描边不被邻项盖住。底色不在此处改，留给调用方按需叠（日志级别那排还要叠主色淡底，见 §16.2.4.5）                                                                                                                  | 补回选中档的三层（描边 / 字重 / 抬层），悬停档保持官方版                                                                                                                                                                                                                            |

> **为什么不干脆"重来一遍、以官方为底"**：实测官方 registry 今天的内容已经与当初
> 引入的那版不同（例如 `accordion` 今天带文档站自己的 `IconPlaceholder` shim、
> `cn` 也从 `cn` 包直接导入），照今天的官方重写会把**未审的上游变化**混进来；
> 而我们的定制是「在官方基础上做加法 / 收敛」（有 git 基线与本表为证），
> 所以正确动作是**保住定制 + 把它登记清楚**，不是重写。

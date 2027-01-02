# 功能需求详述（Feature Specs）

> 与 [feature-catalog.md](feature-catalog.md) 同编号同标题。
> 每条四格：**状态 / 需求 / 行为与验收 / 落点**。「行为与验收」写的是
> **怎么判做到**——能跑命令、能指路径；不写不可判的词。
> 按 [feature-catalog.md](feature-catalog.md) §2 的 26 个域拆到 [feature-specs/](feature-specs/)
> 下的 26 篇分域详述（与目录同一分域边界，编号与状态列保持不变）；做改动前读对应域那篇，
> 改行为同批改它（规则见 [README.md §5](README.md)）。

## 分域详述导航

| 域（与 catalog §2 同序） | 编号前缀 | 详述篇                                         | 条目数 |
| ------------------------ | -------- | ---------------------------------------------- | ------ |
| 2.1 工作区与导航         | `FR-WS`  | [specs-01-ws.md](feature-specs/specs-01-ws.md) | 14     |
| 2.2 账号与访问           | `FR-AU`  | [specs-02-au.md](feature-specs/specs-02-au.md) | 4      |
| 2.3 项目画布             | `FR-CV`  | [specs-03-cv.md](feature-specs/specs-03-cv.md) | 6      |
| 2.4 工坊                 | `FR-WP`  | [specs-04-wp.md](feature-specs/specs-04-wp.md) | 14     |
| 2.5 工作流库             | `FR-WF`  | [specs-05-wf.md](feature-specs/specs-05-wf.md) | 27     |
| 2.6 生成与任务           | `FR-GN`  | [specs-06-gn.md](feature-specs/specs-06-gn.md) | 7      |
| 2.7 队列与执行           | `FR-QE`  | [specs-07-qe.md](feature-specs/specs-07-qe.md) | 4      |
| 2.8 产出与成片           | `FR-OP`  | [specs-08-op.md](feature-specs/specs-08-op.md) | 5      |
| 2.9 模型库               | `FR-MD`  | [specs-09-md.md](feature-specs/specs-09-md.md) | 4      |
| 2.10 控制台              | `FR-CS`  | [specs-10-cs.md](feature-specs/specs-10-cs.md) | 6      |
| 2.11 ComfyUI 后端管理    | `FR-CU`  | [specs-11-cu.md](feature-specs/specs-11-cu.md) | 6      |
| 2.12 LLM 与模式契约      | `FR-LM`  | [specs-12-lm.md](feature-specs/specs-12-lm.md) | 10     |
| 2.13 设置                | `FR-ST`  | [specs-13-st.md](feature-specs/specs-13-st.md) | 10     |
| 2.14 集成                | `FR-MC`  | [specs-14-mc.md](feature-specs/specs-14-mc.md) | 5      |
| 2.15 系列与剧集结构      | `FR-SR`  | [specs-15-sr.md](feature-specs/specs-15-sr.md) | 5      |
| 2.16 成片质量与一致性    | `FR-QA`  | [specs-16-qa.md](feature-specs/specs-16-qa.md) | 10     |
| 2.17 AI 操作者           | `FR-AG`  | [specs-17-ag.md](feature-specs/specs-17-ag.md) | 6      |
| 2.18 资产库              | `FR-AL`  | [specs-18-al.md](feature-specs/specs-18-al.md) | 7      |
| 2.19 角色库              | `FR-CL`  | [specs-19-cl.md](feature-specs/specs-19-cl.md) | 5      |
| 2.20 风格库              | `FR-SL`  | [specs-20-sl.md](feature-specs/specs-20-sl.md) | 3      |
| 2.21 角色脸库            | `FR-FL`  | [specs-21-fl.md](feature-specs/specs-21-fl.md) | 3      |
| 2.22 服饰库              | `FR-CO`  | [specs-22-co.md](feature-specs/specs-22-co.md) | 3      |
| 2.23 装饰库              | `FR-AC`  | [specs-23-ac.md](feature-specs/specs-23-ac.md) | 3      |
| 2.24 特效库              | `FR-EF`  | [specs-24-ef.md](feature-specs/specs-24-ef.md) | 4      |
| 2.25 团队化架构          | `FR-TM`  | [specs-25-tm.md](feature-specs/specs-25-tm.md) | 7      |
| 2.26 代码成片            | `FR-CF`  | [specs-26-cf.md](feature-specs/specs-26-cf.md) | 9      |

## 判据与体量读数

- 编号集合：`feature-catalog.md` §2 的 187 条编号 ⇄ 上表 26 篇的 `#### FR-…` 标题集合，
  由 `tests/product-doc-number-parity.test.ts` 逐条核对；同编号同状态由
  `scripts/gates/doc-product-status-consistency.cjs`（`pnpm doc:check` 的一族）核对。
- 分域篇与本篇均在 `SCOPED_DOCS` 内，`pnpm doc:check` 核对代码落点、相对链接与状态一致性。
- 体量读数：`pnpm doc:lines docs/product/feature-specs` 及 `pnpm doc:lines --all` 给出产品规格各行数
  （软预算 800–1000 行同样适用于产品规格分域篇，本篇与 26 篇分域详述均在 1000 行内）。

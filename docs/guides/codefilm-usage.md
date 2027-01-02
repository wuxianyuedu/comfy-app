# 代码成片：使用与排期

> 「代码成片」是工作台里与工坊并列的成片入口：先写一份结构化**制片合同**，
> 过静态 QA 后由程序化后端逐镜渲染、挑版、合成。需求编号与状态以
> [feature-catalog §2.26](../product/feature-catalog.md) 为准，逐条验收以
> [feature-specs FR-CF](../product/feature-specs/specs-26-cf.md) 为准；本篇只讲「怎么用、
> 怎么估代价」，不复制规范正文，术语按 [术语表 §9](../glossary.md)。

## 1. 什么时候用

- 镜头表、机位、切点、动作与美术参数都能写成结构化数据时，用合同驱动比逐镜
  手工生图更省返工：同一份合同可重复渲染、可挑版本、可再合成。
- 想要自由提示词驱动的出图 / 出视频，仍走工坊（FR-WP），不要拿合同硬凑。
- 合同不是自由代码：只认内置注册表里的 id（切点 / 构图 / 运镜 / 线稿档位 /
  角色 / 配色 / 天穹 / 场景预设），未知 id 在 QA 阶段就报出字段路径。

## 2. 一次最短路径

1. 工作台侧栏「代码成片」→「新建」：从内置两镜模板开始（合同里自带镜头、
   布局与时间轴切片）。
2. 在「制片合同 JSON」文本域改合同；右侧资产目录点选可把内置 id 写进草稿。
   切点用「剪辑节奏」行增删改（边界帧 / 类型 / 软切时长），镜头卡上可逐镜或批量设置
   线稿档位 / 构图 / 运镜；校验问题除顶部 issues 列表外，还会按字段路径归属到切点行与
   镜头卡并高亮对应控件。
3. 点「校验」：读服务端 `validate` 的逐条字段结论；「合同通过静态校验」出现
   才继续。
4. 点「快速预览」（three 后端）：无需 Blender，按时间轴采样首帧合成 mp4，
   工作台就地播放。缺 ffmpeg 时给可读提示而不是白屏。
5. 逐镜点「渲染这镜」（Blender 主链）：按串行运行器排队，SSE 推进度；同一镜
   可渲多版，在镜头卡上「采用」其中一版（采用只挪指针，历史不删）；排队中或
   进行中都能取消。
6. 点「合成成片」：按每镜采用版（无采用取最近成功）拼接，ffprobe 自检时长；
   工作台「成片」区播放结果。

渲染器是**机器前置**，不是应用自带：Blender 走主链，ffmpeg 用于合成，three
快速预览另外要 headless Chromium。缺件时渲染返回 `PRECONDITION_FAILED`，提示里
带补装命令；CI 每日档把 ffmpeg 与 headless shell 作为 E2E 之前的安装前置，
判据本身不改。

## 3. 成本估算与排期

工作台的估算是**读数，不是闸门**——它只帮排片前看见代价，不影响是否允许渲染，
也不是耗时承诺。

- **口径**：每镜成本 ≈ 固定开销 + 帧数 × 帧单价；帧数按 `duration × fps`
  取整，至少 1 帧。
- **帧单价**：以 1080p 实测标定（2026-12-26 本机 Blender 5.3 + RTX 3080 Laptop，120 帧
  1920×1080 样片：干净档墙钟 110.5s、Freestyle 增强 133.8s，各扣 6s 固定开销后约
  **0.87 / 1.06 秒/帧**）；线压感档约 0.95、干笔噪声约 0.91（沿用 Sobel 相对增量）。
  每镜固定开销约 6 秒；档位由镜头的线稿档位与线宽 / 透明度共同决定（增强档、漫画宽线、
  速写半透明都会吃线压感，其中速写另吃干笔噪声）。
- **别拿短样片当单价**：固定启动 / 初始化成本会把 12 帧级小样本摊成高单价，对长镜高估。
  换机器或改渲染链路后，用 ≥100 帧的样片重测单价，例如：
  `COMFYAPP_BLENDER="<Blender 路径>" SMOKE_FRAMES=120 SMOKE_SIZE=1920x1080 pnpm exec tsx scripts/renderer/blender/smoke-freestyle.ts`。
- **界面读数**：工作台顶部显示「本片预计 X 分钟」= 各镜估算秒数之和；旁边的队列读数给出
  已完成 / 进行中 / 排队中的帧数与预计剩余时间，并随渲染流进度更新。排期只作读数、不拦截
  渲染；真正耗时以渲染历史的 `durationMs` 回读为准，估值偏差大就重测单价。

估算法唯一实现是 `src/lib/codefilm/render-budget.ts`；本篇只给口径，数值改动
以实现为准。

## 3.1 配乐（可选）

合同 `render.musicRef: "dusk"`（或更安静的 `"night"`）时，成片合成阶段会按成片时长生成确定性原创配乐
（80 BPM 循环谱面：和弦垫 + 拨弦琶音 + 钟琴 + 主题 + 后半段软底鼓）并以 aac
音轨 mux 进成片；省略即无声。同一时长与预设两次生成的 WAV 逐字节一致。也可单独
生成试听：

```bash
blender -b --factory-startup --python scripts/renderer/blender/score.py -- out.wav 240 dusk
```

命令会打印一行 `SCORE` JSON（时长 / 采样率 / 声道 / 峰值 / 分段 RMS）。

## 3.2 线稿样式与纸面质感

合同 `render.lineStyle` 控制描线与纸面质感，字段全部可选、按「预设默认 → 字段覆盖」解析：

| 字段         | 取值                                   | 作用                                                                            |
| ------------ | -------------------------------------- | ------------------------------------------------------------------------------- |
| `presetRef`  | `clean_anime` / `manga_ink` / `sketch` | 三档内置预设（见下表）                                                          |
| `width`      | 1..8 像素                              | 线宽（覆盖预设）                                                                |
| `taper`      | 0..1                                   | 收笔收细强度：增强档调书法 / 曲率 / 沿描边渐变 + 去尖端；Sobel 档调曲率混宽强度 |
| `jitter`     | 0..1                                   | 线条抖动：增强档为低幅顶点 + 线宽噪声；Sobel 档用确定性噪声调制线量             |
| `opacity`    | 0..1                                   | 墨色不透明度（<1 时 Sobel 档同时启用干笔纸纹）                                  |
| `paperGrain` | 0..1                                   | 纸面颗粒强度（编码一步叠加；0 = 不叠）                                          |
| `paperMode`  | `dots` / `watercolor`                  | 纸面质感档：`dots` 网点 / `watercolor` 水彩边缘                                 |

| 预设          | width | opacity | taper | jitter | paperGrain | paperMode    |
| ------------- | ----- | ------- | ----- | ------ | ---------- | ------------ |
| `clean_anime` | 2     | 1       | 0.2   | 0      | 0          | `dots`       |
| `manga_ink`   | 3     | 1       | 0.5   | 0.15   | 0.2        | `dots`       |
| `sketch`      | 2     | 0.8     | 0.6   | 0.4    | 0.3        | `watercolor` |

- 不写 `lineStyle` 的旧合同仍是原来的干净线（无抖动/颗粒），编码滤镜不变；
- 工作台资产面板「纸面质感」可选 无 / 网点 / 水彩边缘：点选写 `paperMode` + 默认 `paperGrain`（dots 0.25、watercolor 0.3），选「无」写 `paperGrain: 0` 覆盖预设默认并清掉 `paperMode`，其余 `lineStyle` 字段保留；
- `lineQuality: "enhanced"` 的镜头走 Freestyle 墨线（`taper`/`jitter` 完整生效，成本更高）；
  其余镜头走 Sobel 描线（`width≥3` 或 `opacity<1` 才启用线压感）。
- 纸面颗粒在帧序列编码一步叠加，同一合同 / 参数可复现；网点用半规则噪声、水彩边缘用轻模糊 + 均匀颗粒。

## 3.3 角色：参数化与 VRM

合同 `characters[]` 支持两种角色（工作台资产面板「角色」可直接插入内置项）：

- **参数化角色**（`student_girl` / `traveler` 等）：只给 `id` 也有默认值，按 `body` / `head` /
  `eyes` / `hair` / `outfit` 由 `character.py` 用固定几何搭建；
- **内置 VRM 角色**（`seed_san` / `vrm1_constraint_twist`，工作台标「VRM」）：在 `characters[]`
  写 `modelRef`（指向 `scripts/renderer/blender/assets/vrm/<id>.vrm`），外观参数仅作元数据保留。
  渲染经仓库固定载荷 `scripts/renderer/blender/addons/VRM_Addon_for_Blender-4_10_5.zip`（MIT）
  导入，MToon 材质自动补 `facet` AOV 以继续走墨线；humanoid 骨骼映射 contract 动作
  （walk / idle / wave / sit / turn / jump / look_down），shape key 驱动口型 / 表情
  （`viseme` / `emotion` 内置动作，`procedural-actions.ts`）；three 快速预览经 `@pixiv/three-vrm` 加载。
- **资产与许可**：内置 VRM 样例遵循 VRM Public License 1.0，来源与许可见
  `scripts/renderer/blender/assets/vrm/README.md`；新增/替换资产须同时登记许可与来源并走打包清单。
- **边界**：不支持用户上传 VRM（安全边界：只执行仓库固定载荷）；缺 VRM Add-on / 资产 / humanoid
  骨骼时报可读错误，不静默退回参数化角色。

## 4. 当前边界（如实）

- 剧本→合同生成、季合同拆集只在服务端 API 层：工作台没有对应按钮，按灰度读。
- 真渲染依赖机器上的渲染器；没有渲染器时只能做合同 QA 与可读提示，不能出片。

## 5. 关联

- 需求与状态：[feature-catalog §2.26](../product/feature-catalog.md)
- 逐条验收：[feature-specs FR-CF](../product/feature-specs/specs-26-cf.md)
- 术语：[术语表 §9](../glossary.md)
- 合同与渲染计划实现：`src/lib/codefilm/`、`src/server/codefilm/`

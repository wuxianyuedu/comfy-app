# 代码成片：质量评审清单与验收口径

> 成片验收的可复做口径：每轮必跑哪些读数、抽帧看哪几帧、已知限制边界在哪。
> 需求与状态仍以 [feature-catalog §2.26](../product/feature-catalog.md) /
> [feature-specs FR-CF](../product/feature-specs/specs-26-cf.md) 为准；术语按
> [术语表 §9](../glossary.md)。本篇不复制规范正文（规范见
> [03 §3](../standards/03-样式与-tailwind.md) / [11 §11](../standards/11-测试与可观测性.md) 等对应章节）。

## 1. 每轮成片必跑读数

产物目录约定：每次验收把抽帧与日志放在 `.tmp/accept-<日期或批次>/`（本机临时目录，不入库）。

| 读数       | 命令 / 做法                                                                                       | 记录什么                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 成片信息   | `ffprobe -v error -show_streams -show_format -of json <成片.mp4>`                                 | 分辨率、fps、帧数/时长、编码；时长与预期（镜头时长之和 + 转场偏移）对得上                      |
| 墙钟       | 以渲染历史 `durationMs`（工作台/接口回读）为准；必要时同时记命令起止时间                          | 每镜耗时与估算偏差（估算口径见 [codefilm-usage.md](codefilm-usage.md) §3）                     |
| 磁盘空闲   | Windows：`Get-PSDrive -Name <盘符>`；Linux：`df -h .`                                             | 渲染前后剩余空间，确认不会因磁盘满导致半成品                                                   |
| 逐镜帧清理 | 检查渲染临时帧目录（合同/镜头对应的帧输出目录）是否按预期清理                                     | 不应在多次渲染后持续堆积逐帧 PNG；异常堆积先记读数再定位                                       |
| 音轨       | `ffprobe -v error -select_streams a -show_entries stream=codec_name,duration -of json <成片.mp4>` | 合同 `render.musicRef` 存在时应有且仅有一条 aac 音轨且时长≈成片；省略时无音轨（`streams: []`） |

补充：`ffprobe` 只读元数据，不改文件；若机器未安装 ffmpeg/ffprobe，先按工作台提示补装（不写死安装路径）。

## 2. 抽帧位点与判据

从成片或单镜 mp4 抽帧（示例）：

```bash
mkdir -p .tmp/accept-sample
ffmpeg -y -i <成片.mp4> -vf "select=eq(n\,0)" -frames:v 1 .tmp/accept-sample/frame-000.png
```

按需要替换 `select` 表达式或用 `-ss <秒> -frames:v 1` 取指定时刻。至少覆盖以下位点：

| 位点          | 看什么（通过判据）                                                        |
| ------------- | ------------------------------------------------------------------------- |
| 静态构图帧    | 主体在安全边界内；构图符合所选 composition；无遮挡/穿模导致主体缺失       |
| 近景帧        | 脸部/眼部可读，五官不越出头部轮廓；线稿与明暗层正常                       |
| `push` 末端   | 镜头推进后主体仍在画幅内（头/关键部位不被推出画面）；景深/构图未崩坏      |
| `pull` 末端   | 拉远后主体仍可辨识；画幅留边合理，不出现意外裁切                          |
| 换幕 / 切点帧 | 转场类型与合同一致；无意外黑帧/闪白（除非合同明确要求）；前后镜头衔接可读 |
| 末帧          | 画面完整（非黑屏/半帧/缺层）；时长末尾无提前截断                          |

判定方法：先看抽帧图（人眼），再用 `ffprobe` 核对时长/帧数；“看起来不对但元数据正常”时，保留抽帧与命令输出再定位。

## 3. 动作与角色冒烟（改角色/动作时）

动作语义回归使用仓库内冒烟脚本（需要本机 Blender；未安装时跳过，不作为 CI 绿灯替代）：

```bash
COMFYAPP_BLENDER="<本机 Blender 可执行文件路径>" \
  pnpm exec tsx scripts/renderer/blender/smoke-motion.ts
```

脚本会在 `.tmp/smoke-motion`（可用 `SMOKE_OUT` 覆盖）输出动作片与对照片，并比对同帧像素差异；`turn` / `sit` / `jump` 应为 PASS。读数以脚本输出为准。

改线稿样式 / 纸面颗粒时另跑三样式冒烟（输出线宽方差、短段占比与颗粒强度读数，产物 `.tmp/smoke-linestyle`）：

```bash
COMFYAPP_BLENDER="<本机 Blender 可执行文件路径>" \
  pnpm exec tsx scripts/renderer/blender/smoke-linestyle.ts
```

## 4. 已知限制（现状 + 边界）

| 现状                                                                         | 边界 / 说明                                                                                           |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 头部为椭圆球近似；眼白 / 虹膜 / 瞳孔 / 高光为贴合头球面的曲面补片            | 3/4 与侧脸不再越出头部轮廓；正式脸部网格 / 贴图尚未做，五官层次受球体头限制                           |
| 参数化角色为分段刚体（两段四肢 + 肘/膝关节），无蒙皮                         | 无蒙皮与手指逐节变形；动作由肩/肘/髋/膝轴驱动                                                         |
| VRM 角色走 MToon + AOV 描线；内置样例仅 `seed_san` / `vrm1_constraint_twist` | 不支持用户上传 VRM；新增/替换资产须登记许可来源并同步打包白名单（VRM Public License 1.0 / MIT addon） |
| Sobel 路径的 `taper` 是曲率混宽近似，非逐顶点收笔                            | 完整起笔/收笔与顶点抖动在 `lineQuality=enhanced` 的 Freestyle 档；增强档成本更高，只挂特写/样式档     |
| 真实渲染依赖本机 Blender/ffmpeg（及 three 预览所需的 headless Chromium）     | 缺件时只能做合同 QA 与可读提示；CI 只保证装了前置的 E2E 判据，不代表用户机器已就绪                    |

新增限制时写“现状 + 归属范围/后续切片”，不写编号引用。

## 5. 关联

- 使用与排期：[codefilm-usage.md](codefilm-usage.md)
- 需求状态：[feature-catalog §2.26](../product/feature-catalog.md)
- 逐条验收：[feature-specs FR-CF](../product/feature-specs/specs-26-cf.md)
- 渲染实现：`src/lib/codefilm/`、`src/server/codefilm/`、`scripts/renderer/blender/`

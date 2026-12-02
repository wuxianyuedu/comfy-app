## Added

- 轻量 NLE 时间线数据层（ISSUE #5511 / #5486 G-NLE）：`nleTimelineSegments` 按镜头时长排布视频 / 对白 / 字幕时间轴段；`nleSegmentsInRange` 按渲染区间过滤；`mergeNleSegments` 合并同轨道重叠 / 相邻段。编辑视图与渲染导出由后续切片复用现有 ffmpeg 编排。

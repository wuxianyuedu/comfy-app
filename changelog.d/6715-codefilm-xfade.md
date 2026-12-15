## Added

- **代码成片 · 合成转场接线（L3 收尾）**：cuts 全硬切走 concat；有 dissolve/fade_black 时用 ffmpeg `xfade` 链（fade / fadeblack），ffprobe 期望时长扣掉转场；混用硬切与转场明确拒绝（xfade 不接受 0 时长）。用例断言 xfade 参数与时长读数。

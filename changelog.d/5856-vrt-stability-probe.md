## Added

- `scripts/devtools/vrt.mjs` + `scripts/devtools/.vrt-stories.json`：视觉回归的稳定性复验（两轮逐字节比对）与基线采集/比对，12 条显式 `ui/**` story，无容差、无新依赖。
- `.github/workflows/vrt-stability.yml`：只在改到 VRT 本体时跑一次的两轮一致性复验（不是门禁，不进 `COMFYAPP_CI_GATES`）。

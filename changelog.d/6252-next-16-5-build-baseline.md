## Changed

- **落账 Next 16.5.0 的本机构建基线**（ISSUE #6252）：新增
  `docs/audits/2026-12-07-next-16-5-build-baseline.md`，给出同机、同依赖树、只差 `next`
  一个包的 16.5.0 / 16.4.6 冷暖两态读数（墙钟、`Compiled`、峰值 RSS、`.next/cache`）。
  结论按证据强度分开写：暖态编译 16.5 为 106–111s（16.4.6 为 138s，−20%~−23%）、
  `.next/cache` 441–446 MB（16.4.6 为 497–502 MB，约 −11%）、**冷态无结论**（16.5 两次
  冷编译 210s / 144s 自差 66s）、总墙钟被 `output: "standalone"` 的约 9.5 GB 产物复制
  主导，不做版本对比。`launch-and-build.md` §7 的读数表补一行指向该文件与复跑命令。

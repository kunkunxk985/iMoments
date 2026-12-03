# 参考设计系统（只读对照，不参与编译）

这两份 `DESIGN.md` 来自 [VoltAgent/awesome-design-md](https://github.com/VoltAgent/awesome-design-md)
（收录 134 个品牌的设计系统分析），仅作为**讨论与对照**用，不会被 `miniprogramRoot` 打包，也不参与构建。

- `apple-DESIGN.md` —— Apple 官网：摄影优先、单一蓝色交互色、极低密度、"墙消失只剩展品"。
- `stripe-DESIGN.md` —— Stripe：渐变网格 + 高密度信息排版 + 极度克制的层级。

## 使用原则

1. **不要整份抄进本项目。** 把别人品牌的设计语言搬进「拾光相册」，会直接毁掉 `DESIGN.md` 里写的暖纸香槟金主张——
   那正是 Apple HIG 里说的"模板味"（`branding.md › Best practices`）。
2. 值得借的是**结构和写法**：把"视觉氛围 / 色彩角色 / 字号层级 / 组件状态 / 层级与阴影 / 响应式 / 反模式"
   拆成可执行的条目，而不是形容词。
3. 具体数字要**在本项目重新测量**后写进根目录的 `DESIGN.md`，参考值不可直接采用。

## 版权

- 本目录两份文件的文档结构与文字由上述仓库作者整理，仓库以 MIT 发布（见其 README / LICENSE）。
- 其中引用的品牌设计系统描述归各品牌所有；Apple 相关描述源自公开的 Human Interface Guidelines。
  本项目不隶属、也未获这些品牌背书。

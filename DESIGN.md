# iMoments · 拾光相册 — DESIGN.md

> 给 AI 编码/设计代理读的设计契约。放进项目根目录，任何代理（Claude Code / Codex / Cursor / Gemini / Hermes）
> 改这个仓库的 UI 前先读它，就能保证新页面和现有界面是同一套语言，而不是又一次"看起来像另一个 App"。
>
> 技术栈：微信原生小程序（WXML / WXSS / JS）+ 独立 Node.js 后端。
> 尺寸基准：`1rpx = 屏幕宽 / 750`，参考机 iPhone 15（390 × 753 pt，DPR 3）⇒ `1rpx ≈ 0.52px`。
> 令牌唯一真相：`miniprogram/app.wxss` 的 `page {}` 块（48 个 `--*` 变量，含深色覆盖）。

---

## Overview

**一句话命题**：把一场活动的照片，变成一本被认真装帧过的相册——暖纸、香槟金、留白，而不是又一张 9 宫格信息流。

界面密度低。卡片是白色纸面，边框是极细的香槟金线（`rgba(207,169,110,.24)`），阴影只有一层柔光，
没有第二套装饰语言。颜色只有三档：暖白纸、深棕墨、香槟金；红色（`--danger`）只出现在"上传"这个唯一的主行动上。

**签名元素（不可替换）**：一大两小的金银铜领奖台 + 细线矢量图标体系。这两样是这个产品的记忆点，
其他一切应该安静。

**Key characteristics**
- 暖白纸底 `--bg-page` + 白色卡片 `--bg-card`，靠 1rpx 金线和大圆角（32rpx）分层，不靠重阴影。
- 单一强调色香槟金 `--gold`（文字）/ `--brand`（线、渐变、装饰），红色仅用于上传主行动。
- 图标全部是内联 SVG 的细线图标（`miniprogram/utils/icons.js`，25 个，data-URI），**禁止用 emoji 或字符图标占位**。
- 所有颜色走 CSS 变量，页面 wxss 里不允许出现字面量色值（例外：`custom-tab-bar` 必须自带一份，见 Don't）。
- 照片以真实宽高比呈现（`mode="widthFix"`），不做统一 3:4 强裁。

---

## Colors

深色外观不是另一套样式，是同一组令牌换值（`@media (prefers-color-scheme: dark)`）。

### Surface
| Token | Light | Dark | 用途 |
|---|---|---|---|
| `--bg-page` | `#faf7f2` | `#14110e` | 页面底色 |
| `--bg-card` | `#ffffff` | `#1e1a15` | 卡片 / 面板 |
| `--bg-sheet` | `#fffdf9` | `#221d17` | 底部抽屉、tabbar 底 |
| `--bg-soft` | `#f7f3ec` | `#262019` | 次级块、输入框底、详情投票胶囊 |
| `--bg-sunken` | `#ede6da` | `#2b241d` | 图片占位、抽屉大图底、凹陷区 |
| `--bg-glass` | `rgba(255,255,255,.88)` | `rgba(30,26,21,.88)` | 顶部身份胶囊、余票条、筛选胶囊、下载勾选底 |
| `--bg-pill-float` | `rgba(255,255,255,.92)` | `rgba(30,26,21,.88)` | 照片卡浮层胶囊 |
| `--bg-bar` | `rgba(255,253,249,.96)` | `rgba(30,26,21,.94)` | 底部固定下载操作栏 |
| `--bg-mask` | `rgba(20,16,12,.62)` | `rgba(0,0,0,.72)` | 详情抽屉遮罩 |
| `--bg-ai-start` / `--bg-ai-end` | `#fffdf8` / `#f8f0e1` | `#262018` / `#1c1711` | 创建页 AI 策划卡片渐变 |
| `--tint-gold` | `rgba(234,213,176,.36)` | `rgba(207,169,110,.16)` | 口令胶囊、UID、楼层号、AI 注脚浅金底 |
| `--tint-gold-strong` | `rgba(234,213,176,.45)` | `rgba(207,169,110,.22)` | 进行中标签、创建页选中选项底 |
| `--tag-active-bg` | `#4d3512` | `#3d2f1d` | 照片墙激活筛选胶囊底 |
| `--scrim-photo` | `rgba(20,16,12,.34)` | `rgba(0,0,0,.48)` | 瀑布流照片卡底部渐隐暗角 |
| `--scrim-strong` | `rgba(20,16,12,.72)` | `rgba(0,0,0,.80)` | 首页杂志封面头卡底部遮罩（白字实测 ≥ 6.63:1） |
| `--bg-badge-dark` | `rgba(20,16,12,.64)` | `rgba(20,16,12,.74)` | 封面摄影图上的深色磨砂角标（白字 ≥ 5.7:1） |
| `--bg-check-off` | `rgba(20,16,12,.36)` | `rgba(20,16,12,.56)` | 下载页未选中勾选环磨砂底 |

### Text
| Token | Light | Dark | 浅色底实测对比 | 深色底实测 |
|---|---|---|---|---|
| `--ink` | `#2b241c` | `#f5efe6` | 15.31:1（白卡）/ 14.32:1（纸） | 15.14:1（卡）/ 16.46:1（纸） |
| `--ink-2` | `#3d3226` | `#e3d9ca` | 12.48:1 | 12.39:1 |
| `--ink-3` | `#6f6357` | `#b4a897` | 5.84:1（白）/ 5.46:1（纸） | 7.41:1（卡）/ 8.05:1（纸） |
| `--gold` | `#8a6329` | `#dcb072` | 5.39:1 / 5.04:1（金底 4.75:1） | 8.65:1（浅金底 6.39:1） |
| `--gold-deep` | `#4d3512` | `#f1ddba` | 11.45:1（白卡） | 13.01:1（卡）/ 12.57:1（抽屉） |
| `--gold-ink` | `#5b4018` | `#f1ddba` | 9.58:1（金底 7.75:1） | 13.01:1（金底 7.80:1） |
| `--on-gold` | `#4d3512` | `#2b1e0a` | 5.21–7.99:1（金渐变上） | 7.39–9.88:1（金渐变上） |
| `--on-accent` | `#ffffff` | `#ffffff` | 5.28:1（`--danger-deep`）/ 11.45:1（激活标签） | 5.28:1（红底）/ 12.94:1（激活标签） |
| `--danger-text` | `#c8454f` | `#f27c85` | 4.75:1（白卡） | 6.59:1（暗卡） |

### Accent / Line
| Token | Light | Dark | 用途 |
|---|---|---|---|
| `--brand` | `#cfa96e` | `#cfa96e` | 金线、渐变亮端、装饰 |
| `--brand-soft` | `#ead5b0` | `#e4c690` | 金渐变亮柔端（与 `--on-gold` 配对保证对比度） |
| `--danger` / `--danger-deep` | `#d9434e` / `#c8323d` | `#d9434e` / `#c8323d` | 上传球渐变与已投票胶囊（深色不提亮，保证白字 ≥ 5.28:1） |
| `--line` / `--line-soft` / `--line-strong` | `rgba(207,169,110,.24)` / `.16` / `.36` | `rgba(207,169,110,.30)` / `.22` / `.44` | 1rpx 发丝边框与分隔线（三档透明度） |
| `--img-stroke` | `rgba(43,36,28,.08)` | `rgba(255,255,255,.10)` | 1rpx 照片卡 / 封面图内描边 |
| `--glow-a` / `--glow-b` | `rgba(236,214,178,.34)` / `rgba(226,198,152,.24)` | `rgba(207,169,110,.1)` / `.06` | `.silk-page` 顶部两团暖光（深色下几乎收干净） |
| `--card-highlight` | `rgba(255,255,255,.9)` | `rgba(255,255,255,.05)` | 卡片顶部 1rpx 高光 |
| `--card-shadow` / `--card-shadow-soft` | `rgba(72,52,24,.14)` / `.05` | `rgba(0,0,0,.5)` / `.3` | 卡片、照片卡与固定底栏投影 |
| `--gold-shadow` / `--danger-shadow` | `rgba(182,134,62,.55)` / `rgba(200,50,61,.62)` | `rgba(0,0,0,.55)` / `rgba(0,0,0,.62)` | 金色按钮、中心球与上传球投影 |
| `--medal-1-bg` / `--medal-1-ink` | `#e8b948` / `#3d2805` | `#e8b948` / `#3d2805` | NO.1 金冠徽章（7.62:1） |
| `--medal-2-bg` / `--medal-2-ink` | `#d2d8de` / `#262e36` | `#d2d8de` / `#262e36` | NO.2 银冠徽章（9.58:1） |
| `--medal-3-bg` / `--medal-3-ink` | `#d69667` / `#361c09` | `#d69667` / `#361c09` | NO.3 铜冠徽章（6.34:1） |

**规则**：任何新增文字色，必须先算对比度——≤17pt 需要 ≥4.5:1，≥18pt 或粗体需要 ≥3:1。
不达标就用 `--ink-3`，不要发明新的灰色。

---

## Typography

字体：`-apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif`。
不引入自定义字体——小程序包体宝贵，系统中文黑体在 iOS 上就是最优解。

### Hierarchy（实测 px @390pt 宽）

| rpx | px | 角色 | 代表选择器 |
|---|---|---|---|
| 52 | 27.0 | 统计数字 | `.stat-num` |
| 46 | 23.9 | 页面主标题 | `.home-title`、`.center-plus` |
| 36 | 18.7 | 头卡标题 | `.hero-title` |
| 34 | 17.7 | 用户名 | `.profile-name` |
| 30–32 | 15.6–16.6 | 卡片标题 / 段落标题 | `.card-title`、`.section-title`、`.room-name` |
| 27–29 | 14.0–15.1 | 正文（长文/故事/输入） | `.sheet-story`(29rpx)、`.award-body`(27)、`.ai-input`/`textarea`(27–28) |
| 26–28 | 13.5–14.6 | 列表正文、空状态 | `.cmt-body`(28rpx)、`.cmt-input`(28)、`.empty-desc`(26) |
| 23–24 | 12.0–12.5 | 次级说明、胶囊标签 | `.sheet-action`、`.pill-vote`（24rpx） |
| 20–22 | 10.4–11.4 | 最小号：徽章、口令、悬浮球文字 | `.medal-badge`、`.hero-code`、`.fab-txt` |

**规则**
- 最小可用 20rpx（≈10.4px）且只能用于**装饰性徽章**；任何需要阅读的文字 ≥23rpx（12px）。
- 正文（≥两行的段落）不得小于 27rpx（14px）；评论正文已是 28rpx（14.6px），故事 29rpx（15.1px）。
- 层级靠**字号 + 字重（600/650）+ 颜色档位**，不要靠下划线、斜体或第二种字体。

---

## Layout

### Spacing scale（4rpx 基准）
`4 / 8 / 12 / 16 / 18 / 24 / 28 / 32 / 40 / 56 / 84 rpx`
- 页面横向内边距：28rpx；纵向顶部 24rpx。
- 卡片内边距：26–28rpx；卡片间距（`margin-bottom`）：20–24rpx。
- 瀑布流两列间距：18rpx；列内卡片间距：18rpx。
- 页面底部内边距：普通页 `calc(176rpx + env(safe-area-inset-bottom))`（`app.wxss`）；
  含悬浮上传胶囊的页面（照片墙/排行榜）抬到 `calc(272rpx + env(safe-area-inset-bottom))`，避免盖住最后一行。

### Grid
- 照片墙：两列等宽瀑布流，按真实宽高比平衡左右列累计高度（`splitMasonry()`，比例夹在 0.65–1.65）。
- 领奖台：第 1 名整宽大图 → 第 2/3 名 1:1 并排 → 第 4 名起单列紧凑行。
- 首页：整宽杂志封面 Hero 卡（当前活动封面 + 照片墙/排行榜双入口）+ 精简双卡（创建/下载）+ 单行扫码口令加入条 + 单列项目记录。

### Whitespace philosophy
宁可少放一个模块。卡片之间用**间距**分组，不要加分割线、不要加分组标题、不要嵌套卡片。

---

## Elevation & Depth

| 名称 | 值 | 用途 |
|---|---|---|
| 卡片静置 | `inset 0 2rpx 0 var(--card-highlight), 0 14rpx 34rpx -18rpx var(--card-shadow), 0 4rpx 10rpx -4rpx var(--card-shadow-soft)` | `.tactile-card` |
| 金色按钮 | `0 10rpx 22rpx -10rpx var(--gold-shadow)` | `.gold-btn` |
| 上传球 | `0 14rpx 32rpx -8rpx var(--danger-shadow)` | `.fab-upload` |
| 抽屉遮罩 | `var(--bg-mask)` → 抽屉本体 `--bg-sheet` | `.sheet-mask` / `.detail-sheet` |

**层级铁律（z-index）**：页面内容 1–50 → 悬浮球 50 → **自定义 tabbar 90** → 抽屉 120。
但 tabbar 由框架渲染在页面树之外，**120 也盖不过 90**：抽屉打开时必须 `setData({ visible: false })` 把它藏起来。

---

## Shapes

| 半径 | 值 | 用于 |
|---|---|---|
| 胶囊 | `999rpx` | 所有 pill：标签、投票、口令、按钮 |
| 卡片 | `32rpx` | `.tactile-card`、抽屉顶角 `36rpx` |
| 图片 | `26rpx` | 照片卡、领奖台图 |
| 控件 | `22rpx` | 邀请卡、抽屉大图 |
| 小件 | `16–20rpx` | 徽章、输入框 |

---

## Components

### 自定义 tabbar（`custom-tab-bar/`）
**4 个位置**：首页 / 活动 / 下载 / 我的。图标两态（`icons.tabXx` / `tabXxOn`），选中态用 `--gold` 描金。
**文字标签必须有**。tab 只做页面导航，不放动作。

「创建」不是 tab，是压栈页面 `pages/create/index`：入口来自首页的「创建实时相册」卡片和活动页的悬浮上传球，
用 `wx.navigateTo`，顶部返回箭头由导航栏提供；创建成功后 `switchTab('/pages/room/index')` 清栈回到活动页。

### 活动头卡（`.room-hero`）
左：左对齐标题（36rpx）+ 日期·张数（24rpx，`--ink-3`）+ 内嵌胶囊行（可复制口令 + 余票胶囊 + 盲盒开奖，高 56rpx）。
右：邀请卡（124×112rpx，渐变金，SVG 二维码 + 「邀请」，`open-type="share"`）。
背景：`icons.botanical` 花束细线水印置于右下角低透明，不得压过文字。

### 照片卡（`.photo-card`）
`widthFix` 图片 + `1rpx` `--img-stroke` 边框 + 底部 `--scrim-photo` 微遮罩 + 浮层（左：作者胶囊；右：细线心形 SVG + 投票胶囊，最小 56rpx 高）。
图片用 `--bg-sunken` 占位，`lazy-load`。**不要给照片做强裁或统一比例。**

### 详情抽屉（`.detail-sheet`）
默认中档 detent（`62vh`，大图容器收敛至 `31vh` 保证首屏同见故事与投票），上拉或点击顶部把手切到高档（`88vh`，大图容器 `58vh`）；圆角上沿（`36rpx`），顶部 `40×4rpx` 圆角把手（`56rpx` 可点区域）。
支持头部手势跟手拖拽：中档下滑超过 `96rpx` 关闭（否则回弹），高档轻下滑回落中档、大幅下滑关闭；保留图标 `✕` 与 `sheet-mask` 点击关闭。
内容顺序：把手 + 作者·标签 / `原图`·`保存`·`✕` 图标操作组 → 可滚动区（大图 `widthFix` → 故事 → AI 注脚 → 投票 + 短评数 → 楼层短评）→ 底部输入 + 发送。抽屉打开时隐藏 tabbar。

### 领奖台（排行榜）
第 1 名：整宽图 + `NO.1 金冠` 徽章；第 2/3 名：并排双图 + 银/铜徽章；第 4 名起：紧凑行（名次 + 缩略图 + 作者 + 票数）。

### 悬浮上传胶囊（`.fab-upload`）
高 `84rpx` 红色渐变胶囊（右侧 `28rpx`，`bottom: calc(144rpx + safe-area)`，相机 SVG + 「上传」），在排行榜 Tab 下自动收敛为 `80×80rpx` 圆形图标球，避免遮挡 NO.3 票数。

### 按钮
| 类型 | 样式 | 用于 |
|---|---|---|
| 主行动 | `.gold-btn`（金渐变 + `--on-gold` 文字 + 胶囊；整宽加 `.btn-block`） | 创建、保存、发送 |
| 次行动 | `.ghost-btn`（白底 + 金边） | 取消、次要操作 |
| 轻图标行动 | `.sheet-chip-btn` / `.sheet-close`（`--bg-soft` 56rpx 胶囊/圆钮 + SVG） | 抽屉内原图、保存、关闭 |

一屏最多一个主行动。

---

## Do's and Don'ts

### Do
- 新页面从 `.silk-page` 起步，卡片一律 `.tactile-card`，颜色一律 `var(--*)`。
- 新增文字色前先算对比度，把数字写进提交信息。
- 可点控件的**可点区域** ≥ 56rpx（28pt），主行动 ≥ 88rpx（44pt）。
- 图片容器给 `--bg-sunken` 底色，避免加载时白闪。
- 改完用 automator 截图**逐像素**比一遍（见 Verification）。

### Don't
- ❌ 在页面 wxss 里写死色值。令牌之外的颜色即视为新设计语言，需要先在 `app.wxss` 加令牌。
- ❌ 以为 `page` 上的 CSS 变量能传进 `custom-tab-bar`——它在页面树之外，必须自带一份令牌（含深色块）。
- ❌ 用 `<button>` 的默认尺寸：微信给了 `width: 184px` 默认值，类选择器的 `width` 会被吞掉，必须 `!important`。
- ❌ 用 `mode="aspectFit"` 装固定高度图片（竖图会出现约 40% 黑边）。用 `widthFix`。
- ❌ 在 tabbar 上方放底部固定输入条——会被框架层压住，正确做法是暂时隐藏 tabbar。
- ❌ 给 tabbar 中间「+」承载需要返回/停留的跳转：它是动作，不是页面导航。
- ❌ 用 emoji（⌂ ◫ ↓ ○ ♛）当图标。要新图标就加进 `utils/icons.js`，保持同一线宽与金色。

---

## Responsive Behavior

- 全部尺寸用 rpx，不写 px；`env(safe-area-inset-bottom)` 必须出现在所有贴底元素上。
- 两列瀑布流在 320pt 小屏仍成立（列宽由 flex 均分，不设固定宽度）。
- 触摸目标：最小 56rpx，主行动 88rpx，悬浮球 126rpx（实测 65pt）。
- 文字放大：系统字号放大后，胶囊与按钮靠 `padding` 撑高而非固定 `height`，避免裁字。
- 深色：跟随系统，不提供 App 内开关。

---

## Verification（改完必须跑）

```bash
# 1. 语法
for f in $(find miniprogram -name '*.js'); do node --check "$f"; done

# 2. 自动化连接（服务端口需已开启：设置 → 安全设置 → 服务端口）
lsof -nP -iTCP:9420 -sTCP:LISTEN || \
  (cli auto --project "$PWD" --auto-port 9420 &) ; sleep 8

# 3. 截图 + 尺寸/颜色实测（脚本模板见 wechat-miniprogram-dev 技能的模板）
node mp-visual-qa.js       # 或项目外的 scratch 脚本
```

审查清单：
1. 5 个页面各截一张，逐张看过（不要只看首页）。
2. `page.$('.x').size()` 量关键控件尺寸，`el.style('font-size'|'color')` 量实际计算值。
3. 新旧截图做像素 diff——只允许状态栏时钟数字变化。
4. 空库时用 `page.setData({...})` 灌 mock 数据（图片用 `https://picsum.photos/seed/x/800/1200`），
   横竖图都要有，否则发现不了瀑布流和裁切问题。

---

## Iteration Guide

1. **改颜色 / 深色** → 只动 `app.wxss` 令牌块 + `theme.json`，页面不用改。
2. **加页面** → `app.json` 加 `pages/xxx/index`，从 `.silk-page` + `.tactile-card` 起步，沿用 28rpx 内边距。
3. **加图标** → `utils/icons.js` 里按 `svgUri()` 生成，线宽 2.4–2.6，颜色用 `GOLD`/`MUTED` 常量。
4. **加组件** → 先在本文档 Components 段落登记用途与尺寸，再写代码；没登记的先别写。
5. **改交互** → 保持"点开抽屉 → 关掉回原位"的单层结构，不要嵌套模态。

---

## Known Gaps（已知未解决，别当成可以照抄的先例）

- ~~抽屉没有 grabber、没有中档 detent，只有 ✕ 关闭。~~
- 深色外观已实现且对比度达标，但**尚未在真机/模拟器逐页目视验收**。
- ~~无动效编排（仅 `:active` 缩放），无触感反馈（`wx.vibrateShort`）。~~
- 创建页作为压栈页后，深色/返回态还没有逐机型验证。
- `#c2b4a3` 这类历史遗留浅灰已清理，新增代码不得再引入同类。

# iMoments · 拾光相册（原生微信小程序版）

专注手机侧的实时照片收集、互动投票打榜与无损原图批量下载小程序，采用 **原生微信小程序（WXML / WXSS / JS）+ 独立 Node.js / PostgreSQL 后端** 架构，已彻底脱离第三方建站平台。

## 项目结构

```text
iMoments/
├── project.config.json          # 微信开发者工具工程配置（直接导入本仓库根目录即可打开）
├── miniprogram/                 # 原生微信小程序前端（香槟暖白轻相册设计语言）
│   ├── app.json / app.js / app.wxss
│   ├── custom-tab-bar/          # 自定义 4 栏底部导航（首页 | 活动 | 下载 | 我的）
│   ├── utils/
│   │   ├── config.js            # 后端接口地址切换（本地联调 / 正式 HTTPS / 微信云托管）
│   │   └── api.js               # 微信登录、房间、投票、压缩分流 + 原图 wx.uploadFile 上传封装
│   └── pages/
│       ├── home/                # 首页（封面 Hero 卡、双快捷卡、扫码/口令加入、项目记录）
│       ├── room/                # 活动照片墙 + 排行榜双 Tab（瀑布流、1+2 领奖台、详情手势抽屉）
│       ├── create/              # 压栈页：创建实时相册（AI 一键策划 + 手动精调）
│       ├── downloads/           # 相册管理与原图批量保存到手机系统相册
│       └── mine/                # 我的（微信一键登录、昵称同步、开发者接口地址配置）
├── server/                      # 独立 Node.js 后端（纯小程序接口，零网页端残留）
│   ├── index.mjs                # HTTP 服务入口（默认监听本地 8000 端口，生产强制校验证书与密钥）
│   ├── pg-adapter.mjs           # PostgreSQL 适配器（自动初始化 app schema 与表结构）
│   ├── memory-db.mjs            # 零配置本地内存库（未配 DATABASE_URL 时自动启用）
│   ├── storage.mjs              # 磁盘对象存储 + HMAC 签名 URL + 删图同步清理磁盘
│   ├── tests/                   # Node 内置测试套件（npm test）
│   └── core/
│       ├── routes.mjs           # 小程序业务 API（/api/auth/wechat、房间、上传、投票、短评）
│       ├── ai.mjs               # 智谱 GLM / OpenAI 兼容 AI 策展与点评引擎
│       └── account.mjs          # 微信账号与会话哈希工具
├── schema.sql                   # PostgreSQL 数据库表结构
├── docker-compose.yml           # 本地 / 线上 PostgreSQL 容器编排
├── Caddyfile                    # 自动 HTTPS 反向代理配置（供小程序正式合法域名使用）
└── .env.example                 # 环境变量配置模板
```

## 快速开始（本地联调）

### 1. 启动独立后端（Node.js >= 22.13）

```bash
npm install
npm run dev
```

- 默认零配置启动（本地内存库 + `data/uploads/` 磁盘存储），打开健康检查接口 `/api/health` 返回 `{"ok":true}` 即正常。
- 如需接入真实持久化 PostgreSQL：先运行 `docker compose up -d`，再复制 `.env.example` 为 `.env.local` 并开启 `DATABASE_URL` 后重启 `npm run dev`。

### 2. 打开微信开发者工具

1. 打开 **微信开发者工具** → 选择「导入项目」→ 选择本仓库根目录 `iMoments/`。
2. AppID 可先选 **测试号**（`project.config.json` 已默认关闭域名校验 `urlCheck: false`）。
3. 进入模拟器即可跑通 **微信一键登录 → 创建实时相册 → 多选原图上传 → 投票 / 原图批量保存到相册** 全流程。

## 线上部署（VPS + 微信小程序上线）

1. 在服务器上配置 `.env`（`DATABASE_URL`、`PUBLIC_ORIGIN`、`WECHAT_APPID`、`WECHAT_SECRET`、`STORAGE_SIGNING_SECRET`）并运行 `npm start`。
2. 用 [Caddyfile](./Caddyfile) 绑定已备案域名并自动签发 HTTPS 证书。
3. 在微信公众平台将域名加入 `request`、`uploadFile`、`downloadFile` 合法域名列表。
4. 在 `project.config.json` 填入正式 `appid`，在 `miniprogram/utils/config.js` 更新 `DEFAULT_API_BASE`，上传代码提审即可。

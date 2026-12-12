# iMoments · 拾光相册

原生微信小程序（`miniprogram/`）+ 独立 Node.js / PostgreSQL 后端（`server/`）。

```bash
npm install
npm run dev     # 本地启动后端 :8000（未配 DATABASE_URL 时自动使用内存库）
npm run check   # 全部语法检查 + 仓库不变量检查 + 接口与小程序单元测试
```

- 开发者工具导入仓库根目录（`project.config.json`）。
- 生产部署参考 `.env.example`、`schema.sql`、`Dockerfile`、`docker-compose.yml` 与 `Caddyfile`。

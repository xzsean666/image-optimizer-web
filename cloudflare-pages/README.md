# image-optimizer-web Cloudflare Pages

独立的 Cloudflare Pages 前端示例与部署工程，直接安装当前仓库的 `image-optimizer-web` SDK（`"image-optimizer-web": "file:.."`），不修改也不干扰根目录作为 Node.js / npm 包被其他项目安装。

## 目录结构

- `package.json`：独立前端依赖（`image-optimizer-web`、`vite`、`typescript`、`wrangler`、`playwright-core`）
- `pnpm-workspace.yaml`：隔离 pnpm 工作区，避免向上污染或与根目录包冲突
- `vite.config.ts`：静态打包配置，保留 Worker 与 `.wasm` 静态资产路径
- `public/_headers`：Cloudflare Pages 响应头（确保 `.wasm` 返回 `application/wasm`）
- `wrangler.toml`：Cloudflare Pages 配置
- `scripts/deploy.sh`：一键构建并部署到 Cloudflare Pages 的脚本
- `tests/e2e.mjs`：基于真实无头 Chrome 的端到端测试（支持本地 `dist/` 与线上 `pages.dev` URL）

## 本地开发与构建

```bash
cd cloudflare-pages
pnpm install
pnpm run dev        # 本地开发服务器
pnpm run build      # 类型检查 + Vite 静态构建到 dist/
pnpm run test:e2e   # 对 dist/ 执行真实无头 Chrome E2E 测试
```

## 部署到 Cloudflare Pages

提前配置环境变量（或写入 `cloudflare-pages/.env`）：

```bash
export CLOUDFLARE_API_TOKEN="你的_Cloudflare_API_Token"
export CLOUDFLARE_ACCOUNT_ID="你的_Cloudflare_Account_ID"
export CF_PAGES_PROJECT="image-optimizer-web"   # 可选，默认 image-optimizer-web
```

执行部署：

```bash
cd cloudflare-pages
pnpm run deploy
# 或只构建不上传：
bash scripts/deploy.sh --dry-run
# 或部署到预览分支：
pnpm run deploy:preview
```

部署完成后可对线上地址运行完整浏览器 E2E 测试：

```bash
node tests/e2e.mjs --url https://image-optimizer-web.pages.dev/
```

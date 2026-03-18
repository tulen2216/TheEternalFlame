# 🕯️ The Eternal Flame（永恒的烛光）

一个“存在即维护”的实时协作实验：  
全球用户共同维护一根会自然熄灭的数字蜡烛，没有积分奖励，只有“不要让它熄灭”的共同目标。

---

## 项目简介

`The Eternal Flame` 是一个基于 `Node.js + Socket.io + SQLite` 的实时 Web 应用。

- 服务端根据时间差计算蜡烛真实高度，确保所有用户看到同一状态
- 用户点击「添蜡」可提高高度，但有冷却和动态增益限制
- 火种熄灭后进入黑暗时代，24 小时后自动重启新一届
- 记录每一届生存时长和护火者信息，作为历史档案

---

## 在线机制

### 1) 自然衰减

初始高度为 `100%`，按固定速率衰减（默认 `1.5% / 小时`）：

```text
H(now) = H(lastUpdate) - (T(now) - T(lastUpdate)) * R
```

### 2) 添蜡规则

- 默认每次点击增加 `0.5%`
- 当高度 `> 90%` 时，单次增量减半（防止长期顶满）
- 高度上限为 `100%`

### 3) 黑暗时代

- 当高度 `<= 0` 时，进入黑暗时代
- 前端禁用交互并展示重置倒计时
- 默认 `24` 小时后自动重启下一届

---

## 当前功能

- 实时状态广播（Socket.io）
- 服务端统一真值计算（防前端漂移）
- IP 维度频率限制（默认 30 秒一次）
- 护火者记录（IP / 昵称 / 时间）
- 届次历史记录（开始、结束、生存时长）
- 黑暗时代倒计时与自动重启

---

## 技术栈

- **后端**：`Node.js`、`Express`、`Socket.io`
- **数据**：`SQLite (better-sqlite3)`
- **前端**：`HTML + CSS + JavaScript`
- **配置**：`.env`（`dotenv` 读取）

---

## 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. 配置环境变量

```bash
cp .env.example .env
```

### 3. 启动项目

```bash
npm start
```

开发模式（自动监听）：

```bash
npm run dev
```

### 4. 访问

[http://localhost:3000](http://localhost:3000)

---

## 环境变量

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `PORT` | `3000` | 服务端口 |
| `DECAY_RATE_PER_HOUR` | `1.5` | 每小时衰减百分比 |
| `WAX_GAIN` | `0.5` | 单次添蜡基础增量 |
| `RESET_HOURS` | `24` | 黑暗时代持续小时数 |
| `RATE_LIMIT_SECONDS` | `30` | 同一 IP 点击冷却秒数 |
| `SYNC_INTERVAL_MS` | `1000` | 全量状态广播间隔（毫秒） |

---

## API 概览

- `GET /api/state`：获取当前火种状态
- `POST /api/add-wax`：提交一次添蜡（可带 `nickname`）

示例：

```bash
curl -X POST http://localhost:3000/api/add-wax \
  -H "Content-Type: application/json" \
  -d '{"nickname":"tester"}'
```

---

## 部署建议（阿里云 / 宝塔）

- 使用 `PM2` 常驻：`pm2 start server.js --name eternal-flame`
- 由 `Nginx` 反向代理到 `127.0.0.1:3000`
- 站点开启 HTTPS（Let’s Encrypt）
- 记得保留 WebSocket 反代头（`Upgrade` / `Connection`）
- 定期备份 `data/flame.db`

---

## 开源说明

欢迎提交 `Issue` 和 `PR`，可从以下方向参与：

- UI/动效优化
- 反作弊策略增强
- 历史统计和可视化
- Redis 分层存储（实时状态与历史分离）
- 自动化测试与 CI

---

## 路线图（Roadmap）

- [ ] 熄灭时“最后一位见证者”榜单
- [ ] 每届随机火焰主题色（彩蛋）
- [ ] 管理后台（实时观测与手动干预）
- [ ] Docker 一键部署
- [ ] 多语言界面（i18n）

---

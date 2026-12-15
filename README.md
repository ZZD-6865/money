# zz省钱助手

每天记一笔支出，随时知道「本月到现在省下多少钱」「按现在的节奏，月底大概还能省多少」。
纯前端、零依赖、零后端，直接部署在 GitHub Pages 上，电脑和手机浏览器都能用。

详细设计见 [方案文档.md](./方案文档.md)。

## 功能

- **每日记账**：输入金额 → 回车/点按钮即记录；支持快捷金额、分类、备注、补记过去日期、编辑删除（可撤销）
- **本月概览**：本月可用资金（上月结转 + 本月额度）、已花、当前结余、时间进度 vs 花销进度
- **上月结转**：上个月结余自动带到下个月，实时递归计算，可手动校准
- **月底预测**：按「全月日均 0.6 + 近 7 天日均 0.4」加权外推，给出保守 / 中性 / 乐观三档
- **每日可花**：按剩余额度和剩余天数算出「每天还能花多少」
- **备份**：一键导出 JSON，可在另一台设备导入恢复
- **离线可用**：PWA，加到手机主屏幕后像原生 App，断网也能记

## 本地运行

方式一（推荐，Service Worker 才能生效）：在项目目录执行

```powershell
python -m http.server 8080
```

然后打开 http://localhost:8080

方式二：直接双击 `index.html`。可以正常记账，但 `file://` 下不会注册 Service Worker（无离线能力），且部分浏览器的本地存储按文件路径隔离。

## 运行单测

```powershell
node --test tests/calc.test.js
# 或
npm test
```

覆盖：结转递归、补记历史后的重算、负数结转、手动校准、三种额度模式、预测加权与退化、闰月、跨月边界、金额精度。

## 部署到 GitHub Pages

1. 新建仓库，把整个目录推上去（`main` 分支根目录）
2. 仓库 → Settings → Pages → Source 选 `Deploy from a branch` → `main` / `/ (root)` → Save
3. 等一两分钟，访问 `https://<用户名>.github.io/<仓库名>/`

无需构建、无 CI 配置。改完代码 `git push` 就生效（浏览器端 Service Worker 更新可能需刷新一次）。

## 数据说明

所有记账数据保存在浏览器 `localStorage`（键名 `zzsavings.data.v1`），不上传任何服务器。

- 换手机、换浏览器、清理浏览器数据 → **数据不会跟随，会丢失**
- 请定期在「设置 → 导出备份」保存 JSON；换设备后在「导入并合并」还原
- 每次写入前会把上一版留存为本地快照（`zzsavings.backup.v1`），用于应对误操作

## 目录结构

```
index.html              单页入口（三个 Tab 共用）
manifest.webmanifest    PWA 清单
sw.js                   Service Worker（离线缓存）
assets/style.css        全部样式（CSS 变量 / 响应式 / 暗色）
assets/icons/           图标
src/main.js             hash 路由 + 全局重渲染 + PWA 注册
src/store.js            数据层（localStorage 读写、迁移、导入导出）
src/calc.js             纯计算（月度汇总 / 结转递归 / 预测），无 DOM 依赖
src/format.js           金额与日期格式化
src/ui.js               Toast 等公共 UI
src/views/today.js      今日录入与当日账单
src/views/month.js      本月概览 / 预测 / 趋势图 / 历史
src/views/settings.js   额度 / 结转 / 校准 / 备份
tests/calc.test.js      核心计算单元测试
```

## 口径速查

| 名词 | 计算方式 |
|------|---------|
| 本月额度 A | 支出上限模式：A = 上限；预算/收入模式：A = 预算或收入 − 省钱目标 |
| 本月可用资金 M | M = 上月结转 + 本月额度 |
| 当前账面结余 | M − 本月已花 |
| 预计月底结余 | M − 预测全月支出 |
| 剩余每天可花 | (M − 本月已花) ÷ 剩余天数 |

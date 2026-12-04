# 词岸 · Wordshore

为 **2028 年 3 月山东省专升本英语** 准备的本地 + 公网学习工作台。

## 访问地址

- **GitHub Pages**：<https://pagehush.github.io/wordshore-zsb/>
- **GitHub 仓库**：<https://github.com/PageHush/wordshore-zsb>
- **备用固定网址**：<https://wordshore-zsb.deed.page/>
- **本地网址**：<http://127.0.0.1:8787/>（需先启动本地服务）
- **桌面快捷方式**：`词岸 · 专升本英语`，以 Edge 应用窗口打开公网版
- 公网部署与站点令牌说明见 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)。面向零基础学习者，把官方词表、间隔复习、随堂测验和本地优先的安全设计放进同一个页面。

## 打开方式

### 推荐：本地服务器

双击 `启动词岸.cmd`，或在项目目录运行：

```bash
python server.py --open
```

默认地址为 <http://127.0.0.1:8787/index.html>。服务器只绑定 `127.0.0.1`（本机回环地址），不会向局域网暴露。

> 也可以直接双击 `index.html` 打开。除了 PWA 离线缓存与安全响应头，其他功能（词库、学习、复习、备份）都可以使用。浏览器对 `file://` 页面的存储限制可能不同，建议用本地服务器。

## 功能

- **官方 3,000 词**：逐条提取自教育部《高等职业教育专科英语课程标准（2021 年版）》附录词汇表；山东省 2026 年专升本英语考试要求明确以该词表为依据。
- **三层航线**：入门层 2,100、核心层 500、拓展层 400，严格保留官方标记。
- **间隔复习**：新词按 1 → 3 → 7 → 15 → 30 天逐步拉长；忘记的词回到今天。
- **训练场**：新词/复习、随堂小测、听音辨词、拼写训练、薄弱词回炉。
- **学习报告**：掌握度、复习正确率、热力图、近七天节奏、回炉清单。
- **零基础友好**：可直接从最高频的基础词开始，也可以单独打开任意词卡学习。
- **本地优先**：无账号、无统计、无外部 API；进度存在浏览器 `localStorage` 中，可导出/导入带 SHA-256 指纹的备份。
- **响应式 + PWA**：手机、平板、电脑均可使用；通过本地服务器打开后可离线缓存和安装到桌面。

## 数据结构

构建后的词库位于 `assets/js/data.js`，由 `scripts/build_vocab.py` 生成。每个词条保留：

- 官方原词、展示形式（含斜杠变体）、层级、官方顺序；
- 音标、词性/中文释义、例句、短语搭配、记忆提示、词形变化、语料频次；
- 数据版本与 SHA-256 完整性指纹。

**词表来源**：山东省教育招生考试院《山东省 2026 年普通高等教育专科升本科招生考试公共基础课考试要求》明确英语词汇依据《高等职业教育专科英语课程标准（2021 年版）》所附词汇表。2028 年考试要求尚未发布，词表如更新，应以官方最新文件为准。

**词典数据**：ECDICT（MIT）与 CET4/高中开放词典数据用于补充释义、例句、音标；人工校订项见 `sources/curated-overrides.json` 和 `sources/extra-examples.json`。`sources/build-report.json` 记录覆盖率和缺失项。

## 开发与校验

```bash
# 重新构建词库（需要原始开放词典数据；默认读取 WORD_BANK_SOURCE_DIR）
python scripts/build_vocab.py --source-dir D:/DS

# 数据完整性、字数、层级和 HTML 安全校验
python scripts/validate_data.py

# 核心逻辑单元测试（直接执行，无需额外测试依赖）
node tests/core.test.js
```

## 安全边界

词岸是 Web 应用层防护，**不是**操作系统防火墙或杀毒软件。它通过严格 CSP、无外部请求、导入校验、数据指纹、只读本地服务来降低风险；不能查杀设备中的病毒木马。请保持 Windows Defender 和系统更新开启。详见 `docs/SECURITY.md`。

## 文档

- [数据来源与覆盖](docs/DATA_SOURCES.md)
- [安全边界与本地护盾](docs/SECURITY.md)
- [公网部署与令牌](docs/DEPLOYMENT.md)
- [零基础使用指南](docs/USER_GUIDE.md)

## 目录

```
index.html                 单页应用外壳
assets/styles.css          视觉与响应式样式
assets/js/core.js          纯逻辑（可在 Node 中测试）
assets/js/app.js           UI 与交互
assets/js/data.js          构建后的 3,000 词（勿手改）
assets/icons/              本地 PWA 图标
scripts/build_vocab.py     词库构建与来源合并
scripts/validate_data.py   数据/页面校验
scripts/generate_icons.py  本地图标生成
tests/core.test.js         核心逻辑测试
server.py                  127.0.0.1-only 本地服务器
sw.js                      Service Worker 离线缓存
docs/                      安全、数据与使用说明
```

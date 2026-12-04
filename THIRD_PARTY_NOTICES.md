# Third-party notices

词岸的应用代码（HTML/CSS/JS/Python）为本项目实现。词库与学习字段依赖以下来源：

## 官方词表

教育部《高等职业教育专科英语课程标准（2021 年版）》附录词汇表，共 3,000 词。
来源：<http://www.moe.gov.cn/srcsite/A07/moe_737/s3876_qt/202104/t20210409_525482.html>

山东省教育招生考试院 2026 年专升本英语考试要求：
<https://www.sdzk.cn/NewsInfo.aspx?NewsID=7081>

官方文本属于政府公开信息；本项目的词库整理、注释和学习功能为独立实现，不代表官方背书。

## ECDICT

中文释义、词形、部分音标与词频。
Repository: <https://github.com/skywind3000/ECDICT>
License: MIT（见上游 LICENSE）。

## KyleBing/dict

CET4 / 高中词书的例句、短语、记忆提示等辅助字段。
Repository: <https://github.com/KyleBing/dict>
该仓库当前未附独立 LICENSE。本项目仅在本地个人学习场景使用其派生字段；如再分发本项目，请先核实该仓库数据的再分发授权，或替换该数据源。

## CMU Pronouncing Dictionary / eng_to_ipa

构建时把 CMU ARPAbet 发音转换为 IPA，生成结果写入 `assets/js/data.js`；运行时不需要 Python 或该包。
CMUdict: <https://github.com/cmusphinx/cmudict> (BSD-style license)
eng_to_ipa: <https://pypi.org/project/eng-to-ipa/>（仅作为构建工具使用）

## 人工校订

对于缩写、专业义项、缺失释义与部分例句，项目维护者在 `sources/curated-overrides.json`、`sources/extra-examples.json` 中做了校订。这些校订仍属于学习辅助内容，不构成官方答案。

## 图标与视觉

所有图标、LOGO、纹理和装饰均由本项目使用本地 SVG/Pillow 生成，不加载第三方字体、图片或图标库。

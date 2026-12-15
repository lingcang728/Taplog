# 项目文档（Group 17）

这里放的是课程设计项目的计划和文档，大家都在这里改。改完以后提交并推送，别人 `git pull` 就能看到最新版本。

| 文件 | 用途 |
|---|---|
| [项目总计划.md](项目总计划.md) | 整个项目先做什么、后做什么，以及每一步具体怎么做 |
| [精简任务表.md](精简任务表.md) | 一页看完：从调研到报告，真正要做的事 |
| [任务表.md](任务表.md) | 详细待办清单，做完一项就把 `- [ ]` 改成 `- [x]` |
| [软件开发计划.md](软件开发计划.md) | 最终软件怎么做：界面、数据、接 AI 的做法、12/6 验证和每天的安排（草稿，12/8 组会定） |
| [Proposal.md](Proposal.md) | 项目提案（已提交） |
| [最终报告.md](最终报告.md) | 最终报告的工作稿，按课程模板排好章节。每完成一项任务就往里写一点 |
| [materials/素材登记.md](materials/素材登记.md) | 讲座素材登记表：英文正式测试素材（E01–E03 及备选）、中文背景池与本地文件索引 |
| [materials/英文素材概念关系清单.md](materials/英文素材概念关系清单.md) | 英文正式测试素材（E01、E02、E03）的主要概念、关系、建议配图与核实过的远距离补充 |
| [materials/测试用例.md](materials/测试用例.md) | 每场讲座的“结论 → 远处补充”时间点、正式测试题和标准答案、原型要用的要点和片段 |
| [materials/字幕扫描结果.md](materials/字幕扫描结果.md) | 字幕扫描脚本的输出 |
| [research/访谈提纲.md](research/访谈提纲.md) | 线上访谈提纲（英文）：开场白、4 个问题、文字版、记录表；末尾附中文译文。可直接放进报告附录 |
| [research/访谈总结与分析.md](research/访谈总结与分析.md) | 5 场真人微信语音访谈（P1–P5，11/25）的证据总结与事实边界 |
| [research/网上评价统计与原话.md](research/网上评价统计与原话.md) | 59 条核对过的网上评价分类统计、8 平台分布、去用户名代表性原话与报告 2.2 英文草稿 |
| [research/阶段2整理与用户需求.md](research/阶段2整理与用户需求.md) | 阶段 2 跨来源证据矩阵、3 条用户需求、2 个 Persona、Table 2 PACT 与系统边界、HTA 与检查点 1 草稿 |
| [research/竞品启发式问题清单.md](research/竞品启发式问题清单.md) | 按 Nielsen 10 条原则对竞品截图与走查生成的 17 条候选问题（HE-01–HE-17），供组员逐条裁定 |
| [research/方案演变记录.md](research/方案演变记录.md) | 早期 Taplog → 第一版草图 → TiDB demo → 提示词迭代 → 录音与提问界面的演变记录（供报告第 6 章） |
| [research/Demo试用记录表.md](research/Demo试用记录表.md) | 阶段 3.2 全员 5 维度走查打分表与阶段 3.3 3 人 5 分钟快速试用记录表 |
| [research/技术验证结果表.md](research/技术验证结果表.md) | V1–V7 技术验证实测结果、千问 AI 平台接口选型与工程注意点（脚本在 `app/spikes/`） |
| [设计原则.md](设计原则.md) | 6 条设计原则（课上出处 + 调研依据 + demo 上的位置）和 demo 的布局说明 |
| [AI 使用说明.md](AI 使用说明.md) | 项目里哪里用了 AI，统一记在这一份，其他文档不再零散写 |
| [sketches/tidb-notes-demo.html](sketches/tidb-notes-demo.html) | Demo：TiDB 讲座的图文笔记 + 双时间轴，右键听原声。浏览器直接打开；视频和字幕要在页面里选本地文件 |
| [sketches/recording-and-qa-layout.html](sketches/recording-and-qa-layout.html) | 录音前准备、三栏实时录音页、事后回看 + 黄色提问列与统一问答框的交互布局稿 |
| [diary/](diary/) | Diary 草稿（英文），定稿后再复制进 Word 模板 |
| `figures/` | 报告用图：`Figure1-online-reviews.png/.svg`（网上评价分类统计）、`Figure2-hta-concept-verification.png/.svg`（HTA 任务树）、`Figure-recording-layout.png` / `Figure-review-qa-layout.png`（录音与问答布局图）、`F02-late-caveat-gaps.svg`（早期中文背景统计图） |
| `../../tools/scan_caveats.py` | 扫描讲座字幕，找出“隔很久才补充或改口”的候选句子 |

## 约定

- **视频和字幕不进仓库**：体积大，也有版权问题。目前存在黄奕滔本地。
- **提示块**：标着 TIP 的灰色提示块是写作提示。报告和 Proposal 交稿前全部删掉。
- **题目定位**：所有文档都只写“讲座 / 演讲（talk）”，不写课堂、上课、复习这类说法。
- **字幕扫描脚本**的用法：

```bash
python3 tools/scan_caveats.py <字幕文件夹>/*.srt -o docs/project/materials/字幕扫描结果.md
```

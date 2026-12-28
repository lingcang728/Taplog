# AnchorNote 英文排练稿

## 一、分工与控时

第九组 · 2026 年 12 月 28 日第十七版 · 12 月 29 日答辩

全场 20 分钟含提问。计划 10:42 讲完第 26 页，演示约 3 分 10 秒，13:52 进入问答，留约 6 分钟给问答和机动。第 1–26 页英文约 1042 词，按每分钟 100 词约 10 分 25 秒（用词浅显、衔接完整），另留约 1 分钟给换人、翻页、读数字和看录屏。以实际合练为准。

| 页码 | 时间 | 发言人 | 重点 |
|---|---|---|---|
| 1–15 | 0:00–4:50 | 林韦丞 | 引用例子与痛点、网上核对与访谈、竞品两句、图文笔记、侧栏问答与回听、需求偏差与调整 |
| 16–17 | 4:50–6:02 | 李安逸 | 三版早期草图缺陷与合并、笔记缩略图（VS Code/Xcode）与一致性 |
| 18–19 | 6:02–6:58 | 林韦丞 | 时间轴找主题与连线、右键理由与美观极简 |
| 20–21 | 6:58–7:58 | 黄奕翔 | 断麦状态与错误恢复、首句与全文等待时间 |
| 22 | 7:58–8:34 | 黄奕滔 | 组外对照测试设计、费力程度、易学性 |
| 23–24 | 8:34–9:34 | 李祈恺 | 费力程度、用时偏好、出题漏洞与发现/播放对比 |
| 25–26 | 9:34–10:42 | 林韦丞 | 提示四版演变与外部评审、执行鸿沟与提醒设想 |
| 27 | 10:42–13:52 | 李安逸主控，黄奕翔计时 | 停录看实时输出、TiDB 边长边 refine、原声核对与侧栏提问 |
| 28 | 备用 | 李安逸 | Swift 录屏，正常演示时跳过 |

**台下准备**　开场前李安逸向老师和组员说明只录本组讲解，音频送云端转写、文本送云端生成笔记，征得同意后才打开麦克风，确认波形。演示一开始切到 App 立刻停录、简要展示实时输出后直接退回主页，让本场讲座在后台生成，不录问答。未获同意直接使用排练笔记。

**翻页**　6–7、8–9 各连读一句。12、13、17、18 自动静音循环，边放边讲。第 16 页讲完三版草图后，用鼠标圈出右边两栏（Timeline 和 Outline）。20 单击显示恢复选项说明，21、24、27 各单击揭晓一次。第 19 页讲右键设计理由与美观极简原则；第 25、26 页看提示四版演变与新版跟随提示。第 29 页为纯英文项目分工页（问答备用，不计入主讲计时）。

## 二、逐页口播
### 第 1 页　AnchorNote

**林韦丞 · 0:00–0:20**　老师和组员同意云端处理后，李安逸只录本组讲解；演示切到 App 立刻点停止，看一眼实时输出就退回主页让后台继续生成。否则用排练笔记。

> **EN**　Hello everyone. We are Group 9. We made AnchorNote for students reviewing long tech talks. It turns recordings into visual notes. Right-click any part to hear the speaker.

### 第 2 页　A MySQL incident in a TiDB talk

**林韦丞 · 0:20–0:52**　先说明这是举个例子，指左侧草稿里的两个数字，最后顺势引出我们的软件 AnchorNote，保留数字悬念。

> **EN**　Why do we need this? For example, if I want to use a 33-minute TiDB talk in my article, I only remember two numbers: about a minute, and seven or eight hours. Checking them in the recording is hard. Our app, AnchorNote, is designed to solve this problem.

### 第 3 页　What readers struggled with

**林韦丞 · 0:52–1:18**　先交代基于需求去网上核对、确认确实存在，再指两条 14（每条评价只计一个主类）。

> **EN**　Based on this user need, we checked online to see if others have the same problem, and they really do. We collected 59 public reviews from eight platforms. Fourteen said it is hard to find the original audio. Another fourteen said some information was missing or wrong.

### 第 4 页　When readers want the original recording

**林韦丞 · 1:18–1:38**　点明这是网上找到的两条真实评价，依次指上、下两条原帖。

> **EN**　Here are two real comments we found online. One user remembered the idea, but could not find that moment in the video. Another wanted to listen to the real recording.

### 第 5 页　How students checked a quote

**林韦丞 · 1:38–2:02**　从网评过渡到真人访谈，指 4/5 和右侧访谈引文。

> **EN**　Besides online reviews, we also interviewed five students about reviewing talks. Four had to drag the progress bar back and forth. One said, even with a summary, he still wants to check the original data.

### 第 6 页　Feishu Minutes

**林韦丞 · 2:02–2:09**　竞品第一句前半，说明为什么试现有工具，念完 Tongyi 翻页。

> **EN**　Next, we tried existing tools to see if they solve this. In Feishu and Tongyi,

### 第 7 页　Tongyi Tingwu

**林韦丞 · 2:09–2:15**　接第 6 页说完第一句。

> **EN**　we still have to read long text to find details.

### 第 8 页　NotebookLM

**林韦丞 · 2:15–2:23**　第二句前半，引出思维导图类工具，念完 main ideas 翻页。

> **EN**　Other tools use mind maps. NotebookLM and NoteGPT show the main ideas,

### 第 9 页　NoteGPT

**林韦丞 · 2:23–2:30**　接第 8 页说完第二句。

> **EN**　but they miss the examples and details we need.

### 第 10 页　How AnchorNote makes visual notes

**林韦丞 · 2:30–2:58**　开头明确说这是我们的设计 AnchorNote，指左图里的两种选择；有视频可回看，当前版本基于逐字稿生成图文。

> **EN**　So this is our design, AnchorNote. First, we turn speech into text. Then AI blends explanations and diagrams into visual notes. Look on the left: you can clearly compare two choices. You can also listen to the speaker, or watch the video clip.

### 第 11 页　Why did this reader switch apps?

**林韦丞 · 2:58–3:18**　过渡到网评里的另一个痛点，指 2025 年 7 月小红书帖子，只说这位用户当时的经历。

> **EN**　We also saw another common problem online. In 2025, this Tongyi user had to copy text into another AI app to ask questions. We wanted users to ask right inside the notes.

### 第 12 页　Check the answer against the recording

**林韦丞 · 3:18–3:38**　静音循环。先说明这是我们的侧栏提问设计，指右侧回答，等 03:02 放大后再讲最后一句，看到底栏开始播放再翻页。

> **EN**　This is our design. You can directly ask questions beside the notes. Here I asked about four Swift performance costs. Then I click this timestamp to hear the first one.

### 第 13 页　Right-click a passage to hear it

**林韦丞 · 3:38–3:57**　承接第 12 页提问，转到已知位置直接右键回听；等右键后指高亮和底栏字幕。

> **EN**　What if I already know which part to hear? I just right-click here. The audio starts right away. The highlight and subtitles show what is playing.

### 第 14 页　How we help readers keep their place

**林韦丞 · 3:57–4:18**　先说明这是播放过程中的两张截图对比，指 03:08 和 03:32，强调只有高亮移动、图没动。

> **EN**　Look at these two screenshots during playback. From 3:08 to 3:32, only the highlight moves, and the diagram stays in the same place. I can pause and keep reading. That is our efficiency goal.

### 第 15 页　What changed after five interviews

**林韦丞 · 4:18–4:50**　先交代最初确立用户需求时遇到偏差的背景，再对照初始猜测和四位同学的反馈，交给李安逸。

> **EN**　Actually, when we first defined user needs, we ran into a problem. We guessed students might miss a condition added later. But in five interviews, nobody gave a clear example. Instead, four students said finding a sentence again is hard. So direct replay became our main goal. Next, Anyi will explain our layout.

### 第 16 页　One topic can appear at different times

**李安逸 · 4:50–5:28**　先点明这是三个早期草图设计，依次讲清各自问题；说最后一句时，用鼠标圈一下 PPT 右边两栏（Timeline 和 Outline）。

> **EN**　To design the layout, we drew three early sketches: a concept map, a timeline, and an outline. Each view had a problem. A concept map gets messy. One topic may appear twice, so a timeline splits it, while an outline hides when it happened. None of them alone could clearly show the notes. So we combined the timeline and outline. Here are these two views.

### 第 17 页　The minimap and the timeline

**李安逸 · 5:28–6:02**　先点明这是我们的最终侧栏设计，指放大的 Notes 和 Talk；结合 VS Code / Xcode 代码编辑器讲一致性，再交给林韦丞。

> **EN**　This is our sidebar design with two bars. The left bar is a minimap of the notes by topic. Code editors like VS Code and Xcode have this too, so users who know them can drag it right away. This follows consistency. The right bar shows audio by time. Next, Weicheng will show an example.

### 第 18 页　Finding a topic on the timeline

**林韦丞 · 6:02–6:28**　先说这是举例子，指左侧 10:27，再沿录屏中的线指向右侧。这里点时间轴会跳转，和 P13 正文右键不同。

> **EN**　For example, suppose I remember a topic, DynamoDB Streams, but not the time. I move my mouse along the timeline and see 10:27. I click to listen. Each line also links a note to its audio clip.

### 第 19 页　Why right-click for playback?

**林韦丞 · 6:28–6:58**　先抛出为什么用右键的问题，指鼠标左右键，再指美观与极简设计；留悬念给第 22 页测试，交给黄奕翔。

> **EN**　You may ask, why choose right-click to play audio? Left-click selects text and interacts with diagrams. Putting play buttons on every detail would fill the page. Right-click fits aesthetic and minimalist design. But how will new users know? We will test that later. First, Yixiang will cover system status and loading speed.

### 第 20 页　What if the microphone disconnects?

**黄奕翔 · 6:58–7:22**　先交代现场录音场景，指弹窗里的 saved 和系统状态可见性；讲完单击，指出换麦继续和直接结束（错误恢复）。

> **EN**　During live recording, what if the mic disconnects? The app pauses and shows the first 12 minutes and 30 seconds are saved. That gives visibility of system status. For error recovery, I can switch mics and keep recording, or finish here.

### 第 21 页　Reading while AI writes the notes

**黄奕翔 · 7:22–7:58**　先交代导入长讲座等待太久的问题，指首句 647 秒和 9.7 秒；单击后比较完整笔记 647 秒和 654 秒（两次都约 11 分钟）。

> **EN**　Another problem was waiting too long after importing a talk. We tested the same 24-minute talk before and after our fix. Wait for the first line dropped from 647 seconds to 9.7 seconds. Full notes still take about 11 minutes because AI needs time, so we let users read earlier. Next, Yitao will explain our test.

### 第 22 页　How we tested the two versions

**黄奕滔 · 7:58–8:34**　先说明测试目的和 4 位组外同学，指同一个 Swift 例子的两个版本，再指底部 Play 题目；交给李祈恺。

> **EN**　To see if visual notes really help, we tested four students outside our group. Each tried two talks: one visual, one text only. Both had the same content and audio replay. We asked how tiring each felt. To test learnability, we asked them to play audio without teaching right-click. Over to Qikai.

### 第 23 页　Readers reported less effort with illustrated notes

**李祈恺 · 8:34–9:00**　依次指表里的费力程度（越低越轻松）、四题平均总用时和版本偏好。

> **EN**　Here are our test results. Students rated effort from 1 for easy to 5 for tiring. Visual notes got 2.5, and text only got 3.5. Average time was also faster: 162 versus 238 seconds. Three of four preferred visual notes.

### 第 24 页　Full marks without playing the audio

**李祈恺 · 9:00–9:34**　先引出易学性测试和出题漏洞，指四个勾和 208 bytes 后单击；指底部对比表，总结右键还是隐蔽，交给林韦丞。

> **EN**　What about learnability? We found a flaw in our own question. On Swift, P3 got all four right in 123 seconds, yet nobody played audio, because both versions already showed 208 bytes. Across both talks, three found right-click and three played audio, but only two did both. So right-click stayed hidden. Next, Weicheng will show our fix.

### 第 25 页　How we revised the playback hint

**林韦丞 · 9:34–10:08**　开头点明右键提示改了四版，依次指固定图标、页首提示、外部评审 2/5 截图评分和底部跟随鼠标新版。

> **EN**　We revised the right-click hint four times. First, a fixed icon covered the diagram. Next, we moved the tip to the top, but P3 did not read it carefully. Then we tried a 2.5-second wait. A reviewer checked our screenshots and gave visibility and affordance 2 out of 5. Now the tip follows the mouse right away, though we still need to test it with new users.

### 第 26 页　How long should the hint stay?

**林韦丞 · 10:08–10:42**　先指执行鸿沟，再说明为何不能一直显示，依次讲现版和下一步设想；最后引出现场演示，呼应第 2 页 TiDB 两个数字。

> **EN**　Wanting to listen without knowing where to click is the gulf of execution. The tip helps, but showing it forever is annoying. Today, it shows on the first three visits and hides after one right-click. Next, we may stop after three right-clicks and remind twice after a month. Now let’s start our live demo. Anyi, let’s check the two TiDB numbers.

## 三、现场演示与备用录屏

### 第 27 页　Let’s check the numbers in our draft

**李安逸 · 10:42–13:52**　李安逸操作，黄奕翔计时。切到 App 点停止看实时输出 → 退出导入 TiDB 片段 → 讲边长边 refine → 核对两个数字并回听 → 同讲座提问（Why did fixing take so long?）→ 回 P27 单击揭晓。

**+0:00–0:25**　切到 App，指正在录音的界面后立刻点停止（Stop recording），指向刚长出来的实时笔记；不展开细讲。

> **EN**　Let’s switch to our app. Actually, I kept recording our presentation. I’ll stop it now. This is what we built. As soon as AI gets useful points, notes start coming out right away. Users don’t have to wait or feel confused.

**+0:25–0:45**　点返回主页（Back to talks），说明本场讲座会在后台继续生成，马上导入 TiDB 片段。

> **EN**　I’ll go back now. Our talk will finish in the background. Remember the TiDB talk from the start with two numbers to check? I’ll import a short clip now, so we can watch it work live.

**+0:45–1:25**　进到 TiDB 笔记页，边看笔记生长边讲；识别完成后画面变模糊并进入 refine，配合画面解释上下文优化。

> **EN**　Look, the notes grow right away as the talk is recognized, with no waiting. When recognition finishes, the notes blur and AI starts to refine them with the full context. This is fast too, so we can keep reading as it refines.

**+1:25–2:00**　约 10 秒后出现带两个数字的段落；右键回听约 10 秒，暂停并总结核对结果。若超时未出，切预生成笔记。

> **EN**　Here are the two numbers. Let’s right-click and listen. Yes, fixing took seven or eight hours. And for the time, he actually said “less than a minute,” not “about a minute.”

**+2:00–2:45**　在同一个 TiDB 讲座里点 Ask（可选点 Quote the note 引用该段），输入预设问题：Why did fixing take so long?（备选：Why were there two masters?）；回答出来后点时间戳回听原声。

> **EN**　Next, let’s try the Ask feature in the same talk. Only one minute of wrong data, so why did fixing take so long? I can also quote the note, and ask right here. Then I click this timestamp in the answer to hear the speaker explain.

**+2:45–3:10**　切回 PPT 第 27 页，讲到 about a minute 后单击揭晓 less than a minute，收尾进入问答。

> **EN**　Now let’s go back to our draft. We wrote “about a minute,” and we just checked that the speaker said “less than a minute.” That’s our live demo of AnchorNote. We turn long talks into visual notes, and link every part back to the speaker’s voice. Thank you. Any questions?

**备用分支**

- 未获录音同意或本场收音不可用，跳过停录，直接打开排练笔记说 “These notes are from our rehearsal.”，然后退回主页导入 TiDB 片段。
- 导入的 TiDB 片段超过 +1:25 还没出目标数字，退回主页打开同一片段的预生成笔记，说 “I’ll use the notes we prepared from the same clip.” 必要时直接播 01:55–02:04。
- 提问返回慢或没来得及点时间戳，直接跳过回听时间戳，口头说明答案会附带可点击原声链接。
- 界面卡住超过 15 秒，跳第 28 页播放备用录屏，结束前回到第 27 页揭晓原话。最迟 15:00 结束展示。

### 第 28 页　Replay a passage and check an answer

**李安逸 · 备用**　仅卡顿超过 15 秒时跳到这里，Swift 备用录屏含原声。

> **EN**　Here is a video of the same features in a Swift talk. First we replay a part from the diagram, then we check an answer with its time link.

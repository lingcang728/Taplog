#!/usr/bin/env python3
"""Generate sleek dark-mode mobile AnchorNote defense speech PDFs.

Synced verbatim to docs/project/答辩稿.md (v15, 28 slides) and AnchorNote-Group9-Live.pptx.
Mobile-only output (黑底白字 · 112mm × 226mm):
  - 手机版/<姓名>-AnchorNote答辩演讲稿-手机版.pdf  (5 members + 全员总稿)
"""

import html as html_lib
import os
import re
import shutil
import subprocess
import tempfile
from typing import Dict, List, Optional, Tuple

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
SRC_MD = "/Users/kmg/Developer/taplog/docs/project/答辩稿.md"
OUT_ROOT = "/Users/kmg/Developer/taplog/docs/project/答辩演讲稿PDF"

# Dark-mode distinct non-red, non-pink, non-yellow member name pills
MEMBERS = {
    "林韦丞": {"bg": "#152B42", "fg": "#8BC4FF"},  # Blue
    "李安逸": {"bg": "#122E21", "fg": "#7CE6A6"},  # Green
    "黄奕翔": {"bg": "#0F2F33", "fg": "#67DFE3"},  # Teal (no red/pink)
    "李祈恺": {"bg": "#251B44", "fg": "#C3B2FF"},  # Lavender
    "黄奕滔": {"bg": "#32291A", "fg": "#DEC796"},  # Warm sand
}
MEMBER_ORDER = ["林韦丞", "李安逸", "黄奕翔", "李祈恺", "黄奕滔"]

# Textbook / design-principle exact phrases to highlight in fluorescent yellow
HIGHLIGHT_TERMS_EN = [
    "recognition rather than recall",
    "Gestalt continuity",
    "clear feedback and control",
    "consistency with code editors",
    "visibility and affordance",
    "gulf of execution",
    "efficiency goal",
    "learnability",
    "heuristic evaluations",
    "heuristic evaluation",
]
HIGHLIGHT_TERMS_ZH = [
    "识别优于回忆",
    "格式塔连续性",
    "系统状态清楚",
    "代码编辑器保持一致",
    "可见性与示能",
    "执行鸿沟",
    "效率目标",
    "易学性",
    "启发式评估",
]

# English reference answers matched faithfully to v15 Chinese Q&As in 答辩稿.md
QA_EN = {
    1: (
        "Four external students each completed two four-question sets. Right after each set, we asked how tiring it felt from 1 (easy) to 5 (tiring): illustrated notes averaged 2.5 versus 3.5 for text only. "
        "We also observed whether they could find the controls—asking them to play a passage without teaching right-click. Three of four discovered right-click on their own, while P3 answered all Swift questions without finding it, exposing a discoverability problem.",
        "How did you test whether the software itself is usable?",
    ),
    2: (
        "Results from four participants support keeping illustrated notes, though we cannot generalize to all readers. Everyone tried both formats, with two per format on each talk. "
        "On Swift, both illustrated users got all four right while both text-only users earned partial credit (0.5 for the set); on the other talk both versions got full marks. Three preferred illustrated notes, while P2 preferred text only—so we kept both.",
        "With only four testers, can you show illustrated notes are better?",
    ),
    3: (
        "Because 208 bytes was written directly in the notes, and we logged answer accuracy separately from playback. P3 answered all four questions in 123 seconds for full answer credit without replaying audio. "
        "P3 said they hadn’t read the top tip carefully at first; for the other three, our records can’t tell why they didn’t play audio. Next time we will grade playing the target sentence independently as its own task.",
        "Why did nobody play the Swift audio, yet P3 still got full marks?",
    ),
    4: (
        "We added recovery for all three failures. If the mic disconnects, recording pauses and a dialog immediately shows recorded time so you can switch mics or finish and save. "
        "If cloud transcription loses network, local recording keeps running; if the local server drops, you keep the tab open until it reconnects and confirms saving. If regeneration fails, one click restores the previous version.",
        "What if the mic drops, the network fails, or regeneration fails?",
    ),
    5: (
        "We kept left-click for selecting text and interacting with diagrams while avoiding cluttered buttons, so we chose right-click—at the cost of discoverability and overriding the browser menu. "
        "Our earliest icon only showed a timestamp and kept blocking diagrams; the new hint explicitly says “Right-click to play,” appears only on the first three note openings, and hides after one right-click for that visit. "
        "We verified this in Chrome; to see which is easier to discover, we still need new users to compare this hint with a paragraph-edge play button.",
        "Right-click is hard to find and overrides the menu—why not a play button?",
    ),
    6: (
        "We compared how a reader checks the speaker’s words after reading a note. In one Tongyi trial, clicking “Review” jumped to 05:55 with the player still paused, while the target sentence was at 06:26. "
        "In Feishu, clicking the transcript also requires pressing play again. NotebookLM’s mind map shows structure, whereas we want examples beside diagrams, one right-click to hear the audio, and the page staying in place.",
        "How is AnchorNote different from Feishu, Tongyi, and NotebookLM?",
    ),
    7: (
        "Two AI agents sequentially walked through six tasks in the running app—the second saw the first report. After our fixes, an outside reviewer checked six annotated screenshots, raised eight issues, and averaged 3.33/5 across the six principles, scoring visibility and affordance lowest at 2/5. "
        "We added dual-axis titles and bottom padding, and dropped the 2.5-second wait after his critique. AI also helped with coding and transcription, while interviews, user testing, and design decisions were done by the team.",
        "Who ran the heuristic evaluation, and what did AI do?",
    ),
    8: (
        "We check timing and content separately. We spot-checked 12 playback starts, and all 12 landed within 0.4 seconds of the linked sentence’s start—showing those jumps hit close to the target line. "
        "For content accuracy, readers still listen in context: in our opening TiDB example, the speaker says “one minute” and immediately adds “less than a minute,” so that caveat belongs in the citation.",
        "What if the AI summary is wrong or jumps to the wrong timestamp?",
    ),
    9: (
        "Before recording, we explain the purpose and data flow and proceed only with permission from the teacher and all teammates. We record only our group’s presentation, stop before the demo, and do not record Q&A. "
        "Audio and notes stay on our computer; audio is sent to cloud speech recognition, and text goes to the cloud for notes and Q&A. Without consent, we use rehearsal notes instead.",
        "How did you handle privacy for recording our presentation live?",
    ),
}

TURNS = [
    {"pages_str": "1–15", "pages": list(range(1, 16)), "speakers": ["林韦丞"], "kind": "talk"},
    {"pages_str": "16–17", "pages": [16, 17], "speakers": ["李安逸"], "kind": "talk"},
    {"pages_str": "18–20", "pages": [18, 19, 20], "speakers": ["黄奕翔"], "kind": "talk"},
    {"pages_str": "21", "pages": [21], "speakers": ["李祈恺"], "kind": "talk"},
    {"pages_str": "22", "pages": [22], "speakers": ["黄奕滔"], "kind": "talk"},
    {"pages_str": "23–26", "pages": [23, 24, 25, 26], "speakers": ["林韦丞"], "kind": "talk"},
    {"pages_str": "27", "pages": [27], "speakers": ["李安逸", "黄奕翔"], "kind": "demo"},
    {"pages_str": "28", "pages": [28], "speakers": ["李安逸"], "kind": "backup"},
]


def md_inline_clean_raw(text: str) -> str:
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = text.replace("==", "")
    return text.strip()


def format_md_bold(text: str) -> str:
    escaped = html_lib.escape(md_inline_clean_raw(text))
    return re.sub(r"\*\*([^*]+)\*\*", r"<b>\1</b>", escaped)


def apply_highlights(text: str, lang: str) -> str:
    escaped = html_lib.escape(md_inline_clean_raw(text))
    escaped = re.sub(r"\*\*([^*]+)\*\*", r"<b>\1</b>", escaped)
    terms = HIGHLIGHT_TERMS_EN if lang == "en" else HIGHLIGHT_TERMS_ZH
    sorted_terms = sorted((html_lib.escape(t) for t in terms), key=len, reverse=True)
    if lang == "en":
        pattern = re.compile(r"\b(?:" + "|".join(re.escape(t) for t in sorted_terms) + r")\b", re.IGNORECASE)
    else:
        pattern = re.compile("(?:" + "|".join(re.escape(t) for t in sorted_terms) + ")")
    return pattern.sub(lambda m: f"<mark>{m.group(0)}</mark>", escaped)


def member_pill(name: str, muted: bool = False) -> str:
    c = MEMBERS[name]
    cls = "name-pill muted-pill" if muted else "name-pill"
    return f'<span class="{cls}" style="background:{c["bg"]};color:{c["fg"]};">{name}</span>'


def names_in_text(text: str) -> List[str]:
    return [m for m in MEMBER_ORDER if m in text]


def parse_script(path: str) -> dict:
    with open(path, "r", encoding="utf-8") as f:
        raw = f.read()

    sec_parts = re.split(r"^##\s+", raw, flags=re.M)
    sections = {}
    for p in sec_parts[1:]:
        title, _, body = p.partition("\n")
        sections[title.strip()] = body.strip()

    # 1. Overview table
    sec1 = sections["一、分工与控时"]
    overview_rows = []
    for line in sec1.splitlines():
        if line.startswith("|") and not line.startswith("|---") and not line.startswith("| 页码"):
            cols = [c.strip() for c in line.strip("|").split("|")]
            if len(cols) == 4:
                overview_rows.append({
                    "pages_str": cols[0],
                    "speakers": names_in_text(cols[2]),
                    "focus": md_inline_clean_raw(cols[3]),
                })

    # 2. Slides 1-26
    slides: Dict[int, dict] = {}
    for block in re.split(r"^###\s+", sections["二、逐页口播"], flags=re.M)[1:]:
        lines = [l.rstrip() for l in block.splitlines() if l.strip()]
        m_head = re.match(r"第\s*(\d+)\s*页[　\s]+(.+)", lines[0])
        num = int(m_head.group(1))
        title = m_head.group(2).strip()
        zh = ""
        en = ""
        for ln in lines[1:]:
            if ln.startswith("> **中**"):
                zh = re.sub(r"^>\s*\*\*中\*\*[　\s]*", "", ln).strip()
            elif ln.startswith("> **EN**"):
                en = re.sub(r"^>\s*\*\*EN\*\*[　\s]*", "", ln).strip()
        slides[num] = {"num": num, "title": title, "en": en, "zh": zh, "kind": "talk"}

    # 3. Demo (27) and Backup (28)
    for block in re.split(r"^###\s+", sections["三、现场演示与备用录屏"], flags=re.M)[1:]:
        lines = [l.rstrip() for l in block.splitlines() if l.strip()]
        m_head = re.match(r"第\s*(\d+)\s*页[　\s]+(.+)", lines[0])
        num = int(m_head.group(1))
        title = m_head.group(2).strip()
        if num == 27:
            steps = []
            fallbacks = []
            in_fb = False
            cur = None
            for ln in lines[1:]:
                if ln.startswith("**备用分支**"):
                    in_fb = True
                    if cur:
                        steps.append(cur)
                        cur = None
                elif in_fb and ln.startswith("- "):
                    fallbacks.append(ln[2:].strip())
                elif ln.startswith("**+"):
                    if cur:
                        steps.append(cur)
                    cur = {"en": "", "zh": ""}
                elif cur and ln.startswith("> **EN**"):
                    cur["en"] = re.sub(r"^>\s*\*\*EN\*\*[　\s]*", "", ln).strip()
                elif cur and ln.startswith("> **中**"):
                    cur["zh"] = re.sub(r"^>\s*\*\*中\*\*[　\s]*", "", ln).strip()
            if cur:
                steps.append(cur)
            slides[27] = {"num": 27, "title": title, "steps": steps, "fallbacks": fallbacks, "kind": "demo"}
        elif num == 28:
            zh = ""
            en = ""
            for ln in lines[1:]:
                if ln.startswith("> **中**"):
                    zh = re.sub(r"^>\s*\*\*中\*\*[　\s]*", "", ln).strip()
                elif ln.startswith("> **EN**"):
                    en = re.sub(r"^>\s*\*\*EN\*\*[　\s]*", "", ln).strip()
            slides[28] = {"num": 28, "title": title, "en": en, "zh": zh, "kind": "backup"}

    # 4. Q&A and Data Sheet
    sec4 = sections["四、答辩问题预测与简短应答"]
    qa_part, _, data_part = sec4.partition("### 数据速查")
    qas = []
    cur_q = None
    for ln in [l.strip() for l in qa_part.splitlines() if l.strip()]:
        if ln.startswith("> 原则"):
            continue
        m_q = re.match(r"\*\*(\d+)\.\s*(.+?)（([^）]+)）\*\*", ln)
        if m_q:
            if cur_q:
                qas.append(cur_q)
            cur_q = {
                "id": int(m_q.group(1)),
                "q_zh": m_q.group(2).strip(),
                "owners": names_in_text(m_q.group(3)),
                "a_zh": "",
            }
        elif cur_q and ln.startswith("> "):
            cur_q["a_zh"] += (" " if cur_q["a_zh"] else "") + md_inline_clean_raw(ln[2:])
    if cur_q:
        qas.append(cur_q)

    data_rows = []
    for ln in data_part.splitlines():
        if ln.startswith("|") and not ln.startswith("|---") and not ln.startswith("| 指标"):
            cols = [c.strip() for c in ln.strip("|").split("|")]
            if len(cols) == 2:
                data_rows.append((cols[0], cols[1]))

    return {"overview": overview_rows, "slides": slides, "qas": qas, "data_rows": data_rows}


def classify_turns(target: Optional[str]) -> List[str]:
    if target is None:
        return ["own"] * len(TURNS)
    roles = ["own" if target in t["speakers"] else "other" for t in TURNS]
    for i, r in enumerate(roles):
        if r == "own":
            if i - 1 >= 0 and roles[i - 1] == "other":
                roles[i - 1] = "prev"
    for i, r in enumerate(roles):
        if r == "own":
            if i + 1 < len(TURNS) and TURNS[i + 1]["kind"] != "backup" and roles[i + 1] == "other":
                roles[i + 1] = "next"
    return roles


def render_overview(overview: List[dict], target: Optional[str]) -> str:
    rows = []
    for r in overview:
        is_mine = target is not None and target in r["speakers"]
        cls = "ov-mine" if is_mine else ("ov-other" if target is not None else "")
        if r["pages_str"] == "27":
            sp_label = (
                f'<span class="sp-unit">{member_pill("李安逸", muted=(target not in (None, "李安逸")))}<span class="tiny">主控</span></span> '
                f'<span class="sp-unit">{member_pill("黄奕翔", muted=(target not in (None, "黄奕翔")))}<span class="tiny">计时</span></span>'
            )
        else:
            sp_label = " ".join(member_pill(n, muted=(target is not None and n != target)) for n in r["speakers"])
        rows.append(
            f'<tr class="{cls}">'
            f'<td class="c-p">P{r["pages_str"]}</td>'
            f'<td class="c-sp">{sp_label}</td>'
            f'<td class="c-f">{apply_highlights(r["focus"], "zh")}</td>'
            f'</tr>'
        )
    return (
        '<h2>分工</h2>'
        '<div class="ov-wrap">'
        '<table class="ov-table">'
        '<thead><tr><th>页码</th><th>发言人</th><th>内容</th></tr></thead>'
        f'<tbody>{"".join(rows)}</tbody>'
        '</table>'
        '</div>'
    )


def render_script_section(data: dict, target: Optional[str]) -> str:
    slides = data["slides"]
    roles = classify_turns(target)
    parts: List[str] = []

    for turn, role in zip(TURNS, roles):
        p_label = f'P{turn["pages_str"]}' + (" 备用" if turn["kind"] == "backup" else "")
        sp_html = " ".join(member_pill(m, muted=(role != "own")) for m in turn["speakers"])

        if role == "other":
            parts.append(f'<div class="t-other">{sp_html} <span class="t-pages">{p_label}</span></div>')
            continue

        if role in ("prev", "next"):
            ctx_tag = "上文" if role == "prev" else "下文"
            ref_num = turn["pages"][-1] if role == "prev" else turn["pages"][0]
            ref_slide = slides[ref_num]
            if ref_slide["kind"] == "demo":
                cue_en = ref_slide["steps"][-1]["en"] if role == "prev" else ref_slide["steps"][0]["en"]
                cue_zh = ref_slide["steps"][-1]["zh"] if role == "prev" else ref_slide["steps"][0]["zh"]
            else:
                cue_en = ref_slide["en"]
                cue_zh = ref_slide["zh"]
            parts.append(
                f'<div class="t-ctx">'
                f'<div class="t-head">{sp_html} <span class="t-pages">P{ref_num}</span> <span class="t-tag">{ctx_tag}</span></div>'
                f'<div class="ctx-en">{apply_highlights(cue_en, "en")}</div>'
                f'<div class="ctx-zh">{apply_highlights(cue_zh, "zh")}</div>'
                f'</div>'
            )
            continue

        # OWN speaker turn: ONE speaker header line, then pure EN + ZH
        slide_blocks = []
        for pnum in turn["pages"]:
            s = slides[pnum]
            if s["kind"] == "demo":
                demo_lines = [
                    f'<div class="s-demo-block">'
                    f'<p class="en">{apply_highlights(st["en"], "en")}</p>'
                    f'<p class="zh">{apply_highlights(st["zh"], "zh")}</p>'
                    f'</div>'
                    for st in s["steps"]
                ]
                fbs = "".join(f'<li>{html_lib.escape(fb)}</li>' for fb in s["fallbacks"])
                first_line = demo_lines[0] if demo_lines else ""
                rest_lines = "".join(demo_lines[1:])
                slide_blocks.append(
                    f'<div class="s-demo-lead">'
                    f'<div class="s-label"><span class="s-label-text"><span class="s-pnum">P27</span> {html_lib.escape(s["title"])}</span></div>'
                    f'{first_line}'
                    f'</div>'
                    f'{rest_lines}'
                    f'<div class="fb-wrap"><div class="fb-title">备用</div><ul class="fb-list">{fbs}</ul></div>'
                )
            else:
                slide_blocks.append(
                    f'<div class="s-block">'
                    f'<div class="s-label"><span class="s-label-text"><span class="s-pnum">P{pnum}</span> {html_lib.escape(s["title"])}</span></div>'
                    f'<p class="en">{apply_highlights(s["en"], "en")}</p>'
                    f'<p class="zh">{apply_highlights(s["zh"], "zh")}</p>'
                    f'</div>'
                )

        first_sb = slide_blocks[0]
        rest_sb = "".join(slide_blocks[1:])
        acc = MEMBERS[turn["speakers"][0]]
        parts.append(
            f'<div class="t-own" style="--acc-fg:{acc["fg"]};--acc-bg:{acc["bg"]};">'
            f'<div class="t-lead">'
            f'<div class="t-head">{sp_html} <span class="t-pages">{p_label}</span></div>'
            f'{first_sb}'
            f'</div>'
            f'{rest_sb}'
            f'</div>'
        )

    return f'<h2>逐页口播</h2>\n{"".join(parts)}'


def render_qa_section(data: dict, target: Optional[str]) -> str:
    items = []
    for q in data["qas"]:
        qid = q["id"]
        is_mine = target is not None and target in q["owners"]
        cls = "qa-item qa-mine" if is_mine else "qa-item"
        owners_html = " ".join(member_pill(m, muted=(target is not None and not is_mine)) for m in q["owners"])
        items.append(
            f'<div class="{cls}">'
            f'<div class="qa-q">{qid}. {html_lib.escape(q["q_zh"])} {owners_html}</div>'
            f'<p class="qa-a-zh">{apply_highlights(q["a_zh"], "zh")}</p>'
            f'</div>'
        )
    rows = "".join(f'<tr><td class="d-k">{html_lib.escape(k)}</td><td>{format_md_bold(v)}</td></tr>' for k, v in data["data_rows"])
    return (
        '<section class="qa-section">'
        '<h2>问答备用</h2>'
        f'{"".join(items)}'
        '<h3>数据速查</h3>'
        f'<div class="data-wrap"><table class="data-table"><tbody>{rows}</tbody></table></div>'
        '</section>'
    )


CSS_DARK_MOBILE = """
@font-face { font-family: "InterX"; font-weight: 300; src: url("file:///Library/Fonts/Inter-Light.ttf") format("truetype"); }
@font-face { font-family: "InterX"; font-weight: 400; src: url("file:///Library/Fonts/Inter-Regular.ttf") format("truetype"); }
@font-face { font-family: "InterX"; font-weight: 500; src: url("file:///Library/Fonts/Inter-Medium.ttf") format("truetype"); }
@font-face { font-family: "InterX"; font-weight: 600; src: url("file:///Library/Fonts/Inter-SemiBold.ttf") format("truetype"); }
@font-face { font-family: "PFX"; font-weight: 300; src: local("PingFangSC-Light"), local("PingFang SC Light"); }
@font-face { font-family: "PFX"; font-weight: 400; src: local("PingFangSC-Regular"), local("PingFang SC Regular"); }
@font-face { font-family: "PFX"; font-weight: 500; src: local("PingFangSC-Medium"), local("PingFang SC Medium"); }
@font-face { font-family: "PFX"; font-weight: 600; src: local("PingFangSC-Semibold"), local("PingFang SC Semibold"); }

@page {
  size: 112mm 226mm;
  margin: 6.5mm 0 7mm 0;
  background: #141414;
  @bottom-right {
    content: counter(page) " / " counter(pages);
    font-family: "InterX", "PFX", sans-serif;
    font-weight: 300;
    font-size: 7pt;
    color: #6B6B6B;
    padding-right: 6.5mm;
  }
}

* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
html, body {
  margin: 0;
  padding: 0;
  background: #141414;
  color: #F2F2F2;
  font-family: "InterX", "PFX", "PingFang SC", sans-serif;
  font-weight: 300;
  font-size: 9pt;
  line-height: 1.56;
}

mark {
  background: #61541B;
  color: #FFFFFF;
  font-weight: 500;
  padding: 0 2.5px;
  border-radius: 2px;
  -webkit-box-decoration-break: clone;
  box-decoration-break: clone;
}

.name-pill {
  display: inline-block;
  padding: 0.6px 5.5px;
  border-radius: 3px;
  font-size: 7.5pt;
  font-weight: 500;
  line-height: 1.35;
  white-space: nowrap;
  margin-right: 2px;
}
.muted-pill { opacity: 0.62; }
.sp-unit { white-space: nowrap; display: inline-block; }
.tiny { font-size: 6.4pt; color: #8A8A8A; margin: 0 2px 0 1px; }

header {
  padding: 0 6.5mm 6px;
  border-bottom: 0.5pt solid #323232;
  margin-bottom: 6px;
}
h1 {
  margin: 0;
  font-size: 13pt;
  font-weight: 500;
  color: #FFFFFF;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
h1 .name-pill { font-size: 9.2pt; padding: 1px 6.5px; }
.legend { margin-top: 5px; line-height: 1.55; }
.hl-note { font-size: 7.5pt; color: #CCCCCC; margin-top: 3.5px; }

h2 {
  font-size: 9.6pt;
  font-weight: 500;
  color: #FFFFFF;
  margin: 12px 6.5mm 6px;
  padding-bottom: 3px;
  border-bottom: 0.45pt solid #323232;
  break-after: avoid;
}
h3 {
  font-size: 8.6pt;
  font-weight: 500;
  color: #E6E6E6;
  margin: 11px 6.5mm 4px;
  break-after: avoid;
}

.ov-wrap { padding: 0; }
.ov-table { width: 100%; border-collapse: collapse; font-size: 7.2pt; line-height: 1.42; }
.ov-table th {
  text-align: left; font-weight: 500; color: #8E8E8E;
  border-bottom: 0.5pt solid #383838; padding: 2px 3px; font-size: 6.8pt;
}
.ov-table td { padding: 2.6px 3px; border-bottom: 0.35pt solid #262626; vertical-align: top; }
.ov-table th:first-child, .ov-table td:first-child { padding-left: 6.5mm; }
.ov-table th:last-child, .ov-table td:last-child { padding-right: 6.5mm; }
.ov-table .c-p { width: 52px; white-space: nowrap; font-weight: 500; }
.ov-table .c-sp { width: 68px; }
.ov-table .c-sp .name-pill { margin-bottom: 1px; font-size: 6.9pt; padding: 0.3px 4px; }
.ov-table tr.ov-mine td { color: #FFFFFF; background: #262626; }
.ov-table tr.ov-other td { color: #707070; }

.t-other {
  padding: 2.8px 6.5mm;
  margin: 2px 0;
  font-size: 7.4pt;
  color: #6E6E6E;
  display: flex;
  align-items: center;
  gap: 4px;
}
.t-pages { font-size: 7.3pt; color: #8A8A8A; }
.t-tag { font-size: 7pt; color: #7A7A7A; }
.t-head {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-bottom: 6px;
  break-after: avoid;
}
.t-own {
  background: #262626;
  border-radius: 0;
  padding: 9px 6.5mm 8px;
  margin: 5px 0;
  -webkit-box-decoration-break: clone;
  box-decoration-break: clone;
}
.t-lead { break-inside: avoid; }
.t-ctx {
  padding: 5px 6.5mm 5px calc(6.5mm + 7px);
  margin: 4px 0;
  position: relative;
  background: #141414;
  break-inside: avoid;
}
.t-ctx::before {
  content: "";
  position: absolute;
  left: 6.5mm;
  top: 5px;
  bottom: 5px;
  width: 1.5pt;
  background: #303030;
}
.ctx-en { font-size: 7.8pt; color: #7D7D7D; line-height: 1.44; }
.ctx-zh { font-size: 7.1pt; color: #5F5F5F; line-height: 1.4; margin-top: 1.5px; }

.s-block {
  padding: 2px 0 8px;
  break-inside: avoid;
}
.s-block:last-child { padding-bottom: 2px; }
.s-demo-lead { break-inside: avoid; }
.s-label {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin: 10px 0 9px;
  text-align: center;
  break-after: avoid;
}
.t-lead .s-label { margin-top: 7px; }
.s-label::before,
.s-label::after {
  content: "";
  flex: 1 1 14px;
  min-width: 14px;
  height: 0.45pt;
  background: var(--acc-fg, #666666);
  opacity: 0.32;
}
.s-label-text {
  font-size: 8.5pt;
  font-weight: 500;
  color: var(--acc-fg, #D8D8D8);
  line-height: 1.38;
  letter-spacing: 0.01em;
  text-align: center;
}
.s-pnum {
  display: inline-block;
  font-size: 7pt;
  font-weight: 600;
  color: var(--acc-fg, #F2F2F2);
  background: var(--acc-bg, #3A3A3A);
  padding: 0.5px 4.5px;
  border-radius: 3px;
  margin-right: 3px;
  letter-spacing: 0.03em;
  vertical-align: 0.6px;
}
.s-demo-block { padding: 4px 0 4px; break-inside: avoid; }
p.en {
  margin: 0 0 3px;
  font-size: 9.3pt;
  font-weight: 400;
  line-height: 1.54;
  color: #FFFFFF;
}
p.zh {
  margin: 0;
  font-size: 7.7pt;
  font-weight: 300;
  line-height: 1.46;
  color: #ABABAB;
}

.fb-wrap { margin-top: 7px; break-inside: avoid; }
.fb-title { font-size: 7.5pt; font-weight: 500; color: #D8D8D8; margin-bottom: 2.5px; }
.fb-list { margin: 0; padding-left: 14px; font-size: 7.4pt; color: #A6A6A6; line-height: 1.48; }

.qa-section { break-before: page; }
.qa-section h2 { margin-top: 0; }
.qa-item {
  padding: 6.5px 6.5mm;
  margin: 0;
  border-bottom: 0.4pt solid #242424;
  break-inside: avoid;
}
.qa-mine {
  background: #262626;
  border-radius: 0;
  border-bottom: 0.4pt solid #1B1B1B;
  padding: 7px 6.5mm;
  margin: 0;
}
.qa-q { font-size: 8.6pt; font-weight: 500; color: #FFFFFF; line-height: 1.44; margin-bottom: 3px; }
p.qa-a-zh { margin: 0; font-size: 8pt; font-weight: 300; line-height: 1.52; color: #DCDCDC; }

.data-wrap { padding: 0 6.5mm; }
.data-table { width: 100%; border-collapse: collapse; font-size: 7.3pt; line-height: 1.44; break-inside: avoid; }
.data-table td { padding: 2.5px 3px; border-bottom: 0.35pt solid #2B2B2B; vertical-align: top; color: #C8C8C8; }
.data-table td b { color: #FFFFFF; font-weight: 500; }
.data-table .d-k { width: 92px; font-weight: 500; color: #EAEAEA; }
"""


def build_html(data: dict, target: Optional[str]) -> str:
    if target is None:
        doc_title = "AnchorNote 答辩演讲稿 · 全员总稿"
        h1_html = 'AnchorNote 答辩演讲稿 <span class="name-pill" style="background:#303030;color:#F0F0F0;">全员总稿</span>'
    else:
        doc_title = f"AnchorNote 答辩演讲稿 · {target}"
        h1_html = f'AnchorNote 答辩演讲稿 {member_pill(target)}'

    legend_pills = " ".join(member_pill(m) for m in MEMBER_ORDER)
    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>{html_lib.escape(doc_title)}</title>
<style>{CSS_DARK_MOBILE}</style>
</head>
<body>
  <header>
    <h1>{h1_html}</h1>
    <div class="legend">{legend_pills}</div>
    <div class="hl-note"><mark>荧光黄</mark> 原词要点，务必原话讲出，不能漏</div>
  </header>
  {render_overview(data["overview"], target)}
  {render_script_section(data, target)}
  {render_qa_section(data, target)}
</body>
</html>
"""


def render_pdf(html_str: str, pdf_path: str) -> int:
    os.makedirs(os.path.dirname(pdf_path), exist_ok=True)
    tmp = tempfile.mkdtemp(prefix="sp-")
    prof = tempfile.mkdtemp(prefix="cp-")
    hp = os.path.join(tmp, "d.html")
    try:
        with open(hp, "w", encoding="utf-8") as f:
            f.write(html_str)
        subprocess.run(
            [
                CHROME, "--headless", "--disable-gpu", "--no-pdf-header-footer",
                "--no-sandbox", "--virtual-time-budget=8000",
                f"--user-data-dir={prof}",
                f"--print-to-pdf={os.path.abspath(pdf_path)}",
                "file://" + os.path.abspath(hp),
            ],
            check=True, capture_output=True, timeout=120,
        )
        info = subprocess.run(["mutool", "info", pdf_path], capture_output=True, text=True).stdout
        return int([l for l in info.splitlines() if l.startswith("Pages:")][0].split()[1])
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
        shutil.rmtree(prof, ignore_errors=True)


def main():
    data = parse_script(SRC_MD)
    assert len(data["slides"]) == 28, f"Expected 28 slides, got {len(data['slides'])}"
    assert len(data["qas"]) == 9, f"Expected 9 Q&As, got {len(data['qas'])}"

    # Mobile-only for now; remove stale A4 folder if present
    a4_dir = os.path.join(OUT_ROOT, "A4打印版")
    if os.path.exists(a4_dir):
        shutil.rmtree(a4_dir)

    mob_dir = os.path.join(OUT_ROOT, "手机版")
    targets: List[Tuple[Optional[str], str]] = [(m, m) for m in MEMBER_ORDER] + [(None, "全员总稿")]

    for target, label in targets:
        p_mob = render_pdf(build_html(data, target), os.path.join(mob_dir, f"{label}-AnchorNote答辩演讲稿-手机版.pdf"))
        print(f"OK  {label:<6s} | 手机版: {p_mob:2d} 页")


if __name__ == "__main__":
    main()

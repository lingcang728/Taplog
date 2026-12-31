#!/usr/bin/env python3
"""Generate sleek dark-mode mobile AnchorNote defense speech PDFs.

Synced verbatim to docs/project/答辩稿.md (v16) and AnchorNote-Group9-Live.pptx (29 slides).
Output (暗灰主底 + 个人淡色板块底 · 88mm × 192mm):
  - 手机版/<姓名>演讲稿.pdf  (5 members + 全员演讲稿)
"""

import html as html_lib
import os
import re
import shutil
import subprocess
import tempfile
from typing import Dict, List, Optional, Tuple

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
OUT_ROOT = os.path.dirname(os.path.abspath(__file__))
SRC_MD = os.path.join(os.path.dirname(OUT_ROOT), "答辩稿.md")

# Dark-mode distinct non-red, non-pink, non-yellow member name pills & ultra-subtle near-gray dark bands
MEMBERS = {
    "林韦丞": {"bg": "#152B42", "fg": "#8BC4FF", "band": "#16181B"},  # Near-gray w/ tiny blue whisper
    "李安逸": {"bg": "#122E21", "fg": "#7CE6A6", "band": "#161A17"},  # Near-gray w/ tiny green whisper
    "黄奕翔": {"bg": "#0F2F33", "fg": "#67DFE3", "band": "#15191A"},  # Near-gray w/ tiny teal whisper
    "李祈恺": {"bg": "#251B44", "fg": "#C3B2FF", "band": "#18161B"},  # Near-gray w/ tiny lavender whisper
    "黄奕滔": {"bg": "#32291A", "fg": "#DEC796", "band": "#1A1815"},  # Near-gray w/ tiny warm whisper
}
MEMBER_ORDER = ["林韦丞", "李安逸", "黄奕翔", "李祈恺", "黄奕滔"]

# Textbook / design-principle exact phrases to highlight in fluorescent yellow
HIGHLIGHT_TERMS_EN = [
    "consistency", "minimalist design", "system feedback",
    "right-click",
    "visibility and affordance",
    "gulf of execution",
    "efficiency goal",
    "learnability",
    "less than a minute",
]
HIGHLIGHT_TERMS_ZH = [
    "一致性", "系统状态", "错误恢复", "可见性与示能",
    "执行鸿沟", "美观与极简设计", "效率目标", "易学性",
    "启发式评估", "不到一分钟",
]

TURNS = [
    {"pages_str": "1–15", "pages": list(range(1, 16)), "speakers": ["林韦丞"], "kind": "talk"},
    {"pages_str": "16–17", "pages": [16, 17], "speakers": ["李安逸"], "kind": "talk"},
    {"pages_str": "18–19", "pages": [18, 19], "speakers": ["林韦丞"], "kind": "talk"},
    {"pages_str": "20–21", "pages": [20, 21], "speakers": ["黄奕翔"], "kind": "talk"},
    {"pages_str": "22", "pages": [22], "speakers": ["黄奕滔"], "kind": "talk"},
    {"pages_str": "23–24", "pages": [23, 24], "speakers": ["李祈恺"], "kind": "talk"},
    {"pages_str": "25–26", "pages": [25, 26], "speakers": ["林韦丞"], "kind": "talk"},
    {"pages_str": "27", "pages": [27], "speakers": ["李安逸", "黄奕翔"], "kind": "demo"},
    {"pages_str": "28", "pages": [28], "speakers": ["李安逸"], "kind": "backup"},
    {"pages_str": "29", "pages": [29], "speakers": [], "kind": "info"},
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
                    "pages_str": cols[0], "time": cols[1],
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
        slides[num] = {"num": num, "title": title, "en": en, "zh": zh, "kind": "talk", "time": lines[1].split("**")[1].split(" · ")[1]}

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
                    cur = {"en": "", "zh": "", "time": ln.split("**")[1], "action": ln.split("**")[-1].strip()}
                elif cur and ln.startswith("> **EN**"):
                    cur["en"] = re.sub(r"^>\s*\*\*EN\*\*[　\s]*", "", ln).strip()
                elif cur and ln.startswith("> **中**"):
                    cur["zh"] = re.sub(r"^>\s*\*\*中\*\*[　\s]*", "", ln).strip()
            if cur:
                steps.append(cur)
            slides[27] = {"num": 27, "title": title, "steps": steps, "fallbacks": fallbacks, "kind": "demo", "time": lines[1].split("**")[1].split(" · ")[1]}
        elif num == 28:
            zh = ""
            en = ""
            for ln in lines[1:]:
                if ln.startswith("> **中**"):
                    zh = re.sub(r"^>\s*\*\*中\*\*[　\s]*", "", ln).strip()
                elif ln.startswith("> **EN**"):
                    en = re.sub(r"^>\s*\*\*EN\*\*[　\s]*", "", ln).strip()
            slides[28] = {"num": 28, "title": title, "en": en, "zh": zh, "kind": "backup", "time": "备用"}

    # Append P29 Team contributions slide from the updated 29-slide PPTX (Q&A backup, not spoken in main talk)
    slides[29] = {"num": 29, "title": "Team contributions", "en": "", "zh": "", "kind": "info"}
    overview_rows.append({
        "pages_str": "29", "time": "备用",
        "speakers": [],
        "focus": "Team contributions 项目分工页（问答备用）",
    })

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
        return ["other" if t["kind"] == "info" else "own" for t in TURNS]
    roles = ["own" if target in t["speakers"] else "other" for t in TURNS]
    for i, r in enumerate(roles):
        if r == "own":
            if i - 1 >= 0 and TURNS[i - 1]["kind"] != "info" and roles[i - 1] == "other":
                roles[i - 1] = "prev"
    for i, r in enumerate(roles):
        if r == "own":
            if i + 1 < len(TURNS) and TURNS[i + 1]["kind"] not in ("backup", "info") and roles[i + 1] == "other":
                roles[i + 1] = "next"
    return roles


def render_overview(overview: List[dict], target: Optional[str]) -> str:
    rows = []
    for r in overview:
        is_mine = target is not None and target in r["speakers"]
        cls = "ov-mine" if is_mine else ("ov-other" if target is not None else "")
        row_style = f' style="--band:{MEMBERS[target]["band"]};"' if is_mine else ""
        if r["pages_str"] == "27":
            sp_label = (
                f'<span class="sp-unit">{member_pill("李安逸", muted=(target not in (None, "李安逸")))}<span class="tiny">主控</span></span> '
                f'<span class="sp-unit">{member_pill("黄奕翔", muted=(target not in (None, "黄奕翔")))}<span class="tiny">计时</span></span>'
            )
        elif not r["speakers"]:
            sp_label = '<span class="name-pill muted-pill" style="background:#262626;color:#9A9A9A;">全员</span>'
        else:
            sp_label = " ".join(member_pill(n, muted=(target is not None and n != target)) for n in r["speakers"])
        focus_html = apply_highlights(r["focus"], "zh") if (target is None or is_mine) else format_md_bold(r["focus"])
        rows.append(
            f'<tr class="{cls}"{row_style}>'
            f'<td class="c-p">P{r["pages_str"]}<br><small>{r["time"]}</small></td>'
            f'<td class="c-sp">{sp_label}</td>'
            f'<td class="c-f">{focus_html}</td>'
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
        if turn["kind"] == "info":
            if target is not None:
                continue  # Already included in the overview.
            parts.append(
                f'<div class="t-other">'
                f'<span class="name-pill muted-pill" style="background:#262626;color:#9A9A9A;">全员</span> '
                f'<span class="t-pages">P{turn["pages_str"]} · Team contributions（问答备用）</span>'
                f'</div>'
            )
            continue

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
            # No highlight marks inside non-current speaker's prev/next context
            parts.append(
                f'<div class="t-ctx">'
                f'<div class="t-head">{sp_html} <span class="t-pages">P{ref_num}</span> <span class="t-tag">{ctx_tag}</span></div>'
                f'<div class="ctx-en">{format_md_bold(cue_en)}</div>'
                f'<div class="ctx-zh">{format_md_bold(cue_zh)}</div>'
                f'</div>'
            )
            continue

        # OWN speaker turn: ONE speaker header line, then pure EN + ZH
        lead_sb = ""
        rest_sbs: List[str] = []
        for idx, pnum in enumerate(turn["pages"]):
            s = slides[pnum]
            if s["kind"] == "demo":
                demo_lines = [
                    f'<div class="s-demo-block"><div class="action">{st["time"]}　{html_lib.escape(st["action"])}</div>'
                    f'<p class="en">{apply_highlights(st["en"], "en")}</p>'
                    f'<p class="zh">{apply_highlights(st["zh"], "zh")}</p>'
                    f'</div>'
                    for st in s["steps"]
                ]
                fbs = "".join(f'<li>{html_lib.escape(fb)}</li>' for fb in s["fallbacks"])
                first_line = demo_lines[0] if demo_lines else ""
                rest_lines = "".join(demo_lines[1:])
                demo_lead_html = (
                    f'<div class="s-demo-lead">'
                    f'<div class="s-label"><span class="s-label-text"><span class="s-pnum">P27　{s["time"]}</span> {html_lib.escape(s["title"])}</span></div>'
                    f'{first_line}'
                    f'</div>'
                )
                demo_tail_html = f'{rest_lines}<div class="fb-wrap"><div class="fb-title">备用</div><ul class="fb-list">{fbs}</ul></div>'
                if idx == 0:
                    lead_sb = demo_lead_html
                    rest_sbs.append(demo_tail_html)
                else:
                    rest_sbs.append(demo_lead_html + demo_tail_html)
            else:
                block_html = (
                    f'<div class="s-block">'
                    f'<div class="s-label"><span class="s-label-text"><span class="s-pnum">P{pnum}　{s["time"]}</span> {html_lib.escape(s["title"])}</span></div>'
                    f'<p class="en">{apply_highlights(s["en"], "en")}</p>'
                    f'<p class="zh">{apply_highlights(s["zh"], "zh")}</p>'
                    f'</div>'
                )
                if idx == 0:
                    lead_sb = block_html
                else:
                    rest_sbs.append(block_html)

        rest_sb = "".join(rest_sbs)
        acc_owner = target if (target is not None and target in turn["speakers"]) else turn["speakers"][0]
        acc = MEMBERS[acc_owner]
        parts.append(
            f'<div class="t-own" style="--acc-fg:{acc["fg"]};--acc-bg:{acc["bg"]};--band:{acc["band"]};">'
            f'<div class="t-lead">'
            f'<div class="t-head">{sp_html} <span class="t-pages">{p_label}</span></div>'
            f'{lead_sb}'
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
        qa_style = f' style="--band:{MEMBERS[target]["band"]};"' if is_mine else ""
        owners_html = " ".join(member_pill(m, muted=(target is not None and not is_mine)) for m in q["owners"])
        items.append(
            f'<div class="{cls}"{qa_style}>'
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
  size: 88mm 192mm;
  margin: 5.5mm 0 6mm 0;
  background: #000000;
  @bottom-right {
    content: counter(page) " / " counter(pages);
    font-family: "InterX", "PFX", sans-serif;
    font-weight: 300;
    font-size: 6.8pt;
    color: #5C5C5C;
    padding-right: 5mm;
  }
}

* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
html, body {
  margin: 0;
  padding: 0;
  background: #000000;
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
  padding: 0 5mm 6px;
  border-bottom: 0.5pt solid #222222;
  margin-bottom: 6px;
}
h1 {
  margin: 0;
  font-size: 12.6pt;
  font-weight: 500;
  color: #FFFFFF;
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}
h1 .name-pill { font-size: 9pt; padding: 1px 6px; }
.legend { margin-top: 5px; line-height: 1.65; }
.hl-note { font-size: 7.4pt; color: #CCCCCC; margin-top: 3px; }

h2 {
  font-size: 9.4pt;
  font-weight: 500;
  color: #FFFFFF;
  margin: 10px 5mm 5px;
  padding-bottom: 2.5px;
  border-bottom: 0.45pt solid #222222;
  break-after: avoid;
}
h3 {
  font-size: 8.5pt;
  font-weight: 500;
  color: #E6E6E6;
  margin: 10px 5mm 4px;
  break-after: avoid;
}

.ov-wrap { padding: 0; }
.ov-table { width: 100%; border-collapse: collapse; font-size: 6.8pt; line-height: 1.38; }
.ov-table th {
  text-align: left; font-weight: 500; color: #8A8A8A;
  border-bottom: 0.5pt solid #2A2A2A; padding: 2px 2.5px; font-size: 6.5pt;
}
.ov-table td { padding: 2.4px 2.5px; border-bottom: 0.35pt solid #161616; vertical-align: top; }
.ov-table th:first-child, .ov-table td:first-child { padding-left: 5mm; }
.ov-table th:last-child, .ov-table td:last-child { padding-right: 5mm; }
.ov-table .c-p { width: 45px; white-space: nowrap; font-weight: 500; }
.ov-table .c-p small { font-size: 5.9pt; font-weight: 300; color: #767676; }
.ov-table .c-sp { width: 52px; }
.ov-table .c-sp .name-pill { margin-bottom: 1px; font-size: 6.5pt; padding: 0.3px 3.5px; }
.ov-table tr.ov-mine td { color: #FFFFFF; background: var(--band, #171717); }
.ov-table tr.ov-mine .c-p small { color: #B4B4B4; }
.ov-table tr.ov-other td { color: #686868; }

.t-other {
  padding: 2.6px 5mm;
  margin: 2px 0;
  font-size: 7.2pt;
  color: #6E6E6E;
  display: flex;
  align-items: center;
  gap: 4px;
}
.t-pages { font-size: 7.1pt; color: #8A8A8A; }
.t-tag { font-size: 6.9pt; color: #7A7A7A; }
.t-head {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 5px;
  break-after: avoid;
}
.t-own {
  background: var(--band, #171717);
  border-radius: 0;
  padding: 8px 5mm 7px;
  margin: 5px 0;
}
.t-lead { break-inside: avoid; }
.t-ctx {
  padding: 5px 5mm 5px calc(5mm + 6px);
  margin: 4px 0;
  position: relative;
  background: #000000;
  break-inside: avoid;
}
.t-ctx::before {
  content: "";
  position: absolute;
  left: 5mm;
  top: 5px;
  bottom: 5px;
  width: 1.5pt;
  background: #242424;
}
.ctx-en { font-size: 7.7pt; color: #7D7D7D; line-height: 1.44; }
.ctx-zh { font-size: 7pt; color: #5F5F5F; line-height: 1.4; margin-top: 1.5px; }

.s-block {
  padding: 2px 0 7px;
  break-inside: avoid;
}
.s-block:last-child { padding-bottom: 2px; }
.s-demo-lead { break-inside: avoid; }
.s-label {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin: 9px 0 8px;
  text-align: center;
  break-after: avoid;
}
.t-lead .s-label { margin-top: 6px; }
.s-label::before,
.s-label::after {
  content: "";
  flex: 1 1 10px;
  min-width: 10px;
  height: 0.45pt;
  background: var(--acc-fg, #666666);
  opacity: 0.34;
}
.s-label-text {
  font-size: 8.1pt;
  font-weight: 500;
  color: var(--acc-fg, #D8D8D8);
  line-height: 1.38;
  letter-spacing: 0.01em;
  text-align: center;
  text-wrap: balance;
}
.s-pnum {
  display: inline-block;
  font-size: 6.7pt;
  font-weight: 600;
  color: var(--acc-fg, #F2F2F2);
  background: var(--acc-bg, #3A3A3A);
  padding: 0.5px 4px;
  border-radius: 3px;
  margin-right: 3px;
  letter-spacing: 0.02em;
  vertical-align: 0.6px;
}
.action { color: var(--acc-fg, #8BC4FF); opacity: 0.88; font-size: 7.2pt; line-height: 1.44; padding-bottom: 2.5px; }
.s-demo-block { padding: 4px 0 4px; break-inside: avoid; }
p.en {
  margin: 0 0 3px;
  font-size: 9.4pt;
  font-weight: 400;
  line-height: 1.54;
  color: #FFFFFF;
}
p.zh {
  margin: 0;
  font-size: 7.8pt;
  font-weight: 300;
  line-height: 1.46;
  color: #B4B4B4;
}

.fb-wrap { margin-top: 7px; break-inside: avoid; }
.fb-title { font-size: 7.5pt; font-weight: 500; color: #D8D8D8; margin-bottom: 2.5px; }
.fb-list { margin: 0; padding-left: 14px; font-size: 7.3pt; color: #AEAEAE; line-height: 1.48; }

.qa-section { break-before: page; }
.qa-section h2 { margin-top: 0; }
.qa-item {
  padding: 6px 5mm;
  margin: 0;
  border-bottom: 0.4pt solid #191919;
  break-inside: avoid;
}
.qa-mine {
  background: var(--band, #171717);
  border-radius: 0;
  border-bottom: 0.4pt solid #0D0D0D;
  padding: 6.5px 5mm;
  margin: 0;
}
.qa-q { font-size: 8.5pt; font-weight: 500; color: #FFFFFF; line-height: 1.44; margin-bottom: 2.5px; }
p.qa-a-zh { margin: 0; font-size: 8pt; font-weight: 300; line-height: 1.52; color: #E0E0E0; }
p.qa-a-zh b { color: #FFFFFF; font-weight: 500; }

.data-wrap { padding: 0 5mm; }
.data-table { width: 100%; border-collapse: collapse; font-size: 7.1pt; line-height: 1.42; break-inside: avoid; }
.data-table td { padding: 2.4px 2.5px; border-bottom: 0.35pt solid #1C1C1C; vertical-align: top; color: #C8C8C8; }
.data-table td b { color: #FFFFFF; font-weight: 500; }
.data-table .d-k { width: 78px; font-weight: 500; color: #EAEAEA; }
"""


CSS_IPAD_MINI_OVERRIDES = """
@page {
  size: 135mm 205mm;
  margin: 7.5mm 0 8mm 0;
  background: #000000;
  @bottom-right {
    font-size: 7.8pt;
    padding-right: 8mm;
  }
}
header { padding: 0 8mm 8px; margin-bottom: 8px; }
h1 { font-size: 15pt; gap: 7px; }
h1 .name-pill { font-size: 10.5pt; padding: 1.2px 7.5px; }
.name-pill { font-size: 8.4pt; padding: 0.8px 6.5px; }
.hl-note { font-size: 8.2pt; margin-top: 4px; }
h2 { font-size: 11pt; margin: 12px 8mm 6px; padding-bottom: 3px; }
h3 { font-size: 9.8pt; margin: 12px 8mm 5px; }

.ov-table { font-size: 8.1pt; line-height: 1.44; }
.ov-table th { font-size: 7.5pt; padding: 3px 3.5px; }
.ov-table td { padding: 3.2px 3.5px; }
.ov-table th:first-child, .ov-table td:first-child { padding-left: 8mm; }
.ov-table th:last-child, .ov-table td:last-child { padding-right: 8mm; }
.ov-table .c-p { width: 62px; }
.ov-table .c-p small { font-size: 6.9pt; }
.ov-table .c-sp { width: 76px; }
.ov-table .c-sp .name-pill { font-size: 7.4pt; padding: 0.4px 4.5px; }
.tiny { font-size: 7pt; }

.t-other { padding: 3.2px 8mm; font-size: 8.2pt; }
.t-pages { font-size: 8pt; }
.t-tag { font-size: 7.8pt; }
.t-own { padding: 10px 8mm 9px; margin: 6px 0; }
.t-ctx { padding: 6.5px 8mm 6.5px calc(8mm + 8px); margin: 5px 0; }
.t-ctx::before { left: 8mm; top: 6.5px; bottom: 6.5px; }
.ctx-en { font-size: 8.9pt; line-height: 1.48; }
.ctx-zh { font-size: 8pt; line-height: 1.44; }

.s-block { padding: 2.5px 0 9px; }
.s-label { gap: 10px; margin: 11px 0 9px; }
.s-label-text { font-size: 9.4pt; }
.s-pnum { font-size: 7.8pt; padding: 0.7px 5px; margin-right: 4px; }
.action { font-size: 8.3pt; line-height: 1.48; padding-bottom: 3.5px; }
.s-demo-block { padding: 5px 0; }
p.en { font-size: 11pt; line-height: 1.56; margin: 0 0 3.5px; }
p.zh { font-size: 9pt; line-height: 1.48; }

.fb-wrap { margin-top: 9px; }
.fb-title { font-size: 8.4pt; margin-bottom: 3px; }
.fb-list { font-size: 8.2pt; line-height: 1.52; padding-left: 16px; }

.qa-item { padding: 7.5px 8mm; }
.qa-mine { padding: 8px 8mm; }
.qa-q { font-size: 9.8pt; margin-bottom: 3px; }
p.qa-a-zh { font-size: 9pt; line-height: 1.54; }
.data-wrap { padding: 0 8mm; }
.data-table { font-size: 8.2pt; line-height: 1.46; }
.data-table td { padding: 3px 3.5px; }
.data-table .d-k { width: 108px; }
"""


def build_html(data: dict, target: Optional[str], ipad_mini: bool = False) -> str:
    if target is None:
        doc_title = "AnchorNote 答辩演讲稿 · 全员总稿"
        h1_html = 'AnchorNote 答辩演讲稿 <span class="name-pill" style="background:#303030;color:#F0F0F0;">全员总稿</span>'
    else:
        doc_title = f"AnchorNote 答辩演讲稿 · {target}"
        h1_html = f'AnchorNote 答辩演讲稿 {member_pill(target)}'

    legend_pills = " ".join(member_pill(m) for m in MEMBER_ORDER)
    extra_css = CSS_IPAD_MINI_OVERRIDES if ipad_mini else ""
    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>{html_lib.escape(doc_title)}</title>
<style>{CSS_DARK_MOBILE}{extra_css}</style>
</head>
<body>
  <header>
    <h1>{h1_html}</h1>
    <div class="legend">{legend_pills}</div>
    <div class="hl-note"><mark>荧光黄</mark> 重点词和操作提示</div>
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
                "--virtual-time-budget=8000",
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
    assert len(data["slides"]) == 29, f"Expected 29 slides, got {len(data['slides'])}"
    assert len(data["qas"]) == 12, f"Expected 12 Q&As, got {len(data['qas'])}"

    mob_dir = os.path.join(OUT_ROOT, "手机版")
    os.makedirs(mob_dir, exist_ok=True)
    # Remove old longer-named PDFs so only the clean "<姓名>演讲稿.pdf" files remain
    for fname in os.listdir(mob_dir):
        if fname.endswith("-AnchorNote答辩演讲稿.pdf"):
            os.remove(os.path.join(mob_dir, fname))

    targets: List[Tuple[Optional[str], str]] = [(m, m) for m in MEMBER_ORDER] + [(None, "全员")]

    for target, label in targets:
        out_path = os.path.join(mob_dir, f"{label}演讲稿.pdf")
        p_mob = render_pdf(build_html(data, target), out_path)
        print(f"OK  手机    {label:<4s} | {os.path.basename(out_path)} | {p_mob:2d} 页")

    # iPad mini edition (135mm × 205mm, matching 8.3-inch 1488:2266 portrait ratio) for 李安逸
    ipad_dir = os.path.join(OUT_ROOT, "iPad-mini版")
    os.makedirs(ipad_dir, exist_ok=True)
    ipad_out = os.path.join(ipad_dir, "李安逸演讲稿-iPad-mini.pdf")
    p_ipad = render_pdf(build_html(data, "李安逸", ipad_mini=True), ipad_out)
    print(f"OK  iPad-m  李安逸  | {os.path.basename(ipad_out)} | {p_ipad:2d} 页")


if __name__ == "__main__":
    main()

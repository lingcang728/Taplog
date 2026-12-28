"""Build the 29-slide live deck with the Python standard library."""
import json
import re
import tempfile
from pathlib import Path
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED, ZIP_STORED

ROOT = Path(__file__).resolve().parent
NAME = "AnchorNote-Group9-Live.pptx"
OUTPUT = ROOT / "dist" / NAME
PAGES = range(1, 30)
PAGE_PART = re.compile(r"ppt/(slides/slide|notesSlides/notesSlide)(\d+)\.xml")
SLOT = re.compile(r"\{\{(text|notes)\.(\d+)\}\}")


def render(part, values, field, raw):
    if not isinstance(values, list) or not all(isinstance(v, str) for v in values):
        raise ValueError(f"{part}: {field} 需为字符串数组")
    xml = raw.decode("utf-8")
    slots = SLOT.findall(xml)
    if slots != [(field, str(i + 1)) for i in range(len(values))]:
        raise ValueError(f"{part}: {field} 需要 {len(slots)} 个按顺序排列的文本段，实际 {len(values)} 个")
    result = SLOT.sub(lambda m: escape(values[int(m[2]) - 1]), xml)
    return result.encode("utf-8")


def read_part(part, pages):
    if part.endswith("/"):
        return b""
    path = ROOT / "template" / part
    # Git ignores MP4s. A local copy of the reference deck can supply missing clips.
    if part.endswith(".mp4") and not path.exists():
        original = ROOT.parent / NAME
        if not original.is_file():
            raise FileNotFoundError(f"缺少 {path}，请恢复视频或将定稿 {NAME} 放在源码目录的上一级")
        with ZipFile(original) as reference:
            return reference.read(part)
    raw = path.read_bytes()
    match = PAGE_PART.fullmatch(part)
    if match:
        field = "notes" if match[1].startswith("notes") else "text"
        raw = render(part, pages[int(match[2])][field], field, raw)
    if part.endswith((".xml", ".rels")):
        ET.fromstring(raw)
    return raw


def check(path, pages):
    with ZipFile(path) as deck:
        bad = deck.testzip()
        if bad:
            raise ValueError(f"压缩包校验失败 {bad}")
        for n, data in pages.items():
            for key, stem in [("text", "slides/slide"), ("notes", "notesSlides/notesSlide")]:
                root = ET.fromstring(deck.read(f"ppt/{stem}{n}.xml"))
                if [t.text or "" for t in root.findall(".//{*}t")] != data[key]:
                    raise ValueError(f"第 {n} 页 {key} 写入不完整")
        if sum(name.endswith(".mp4") for name in deck.namelist()) != 5:
            raise ValueError("缺少演示视频")


def main():
    pages = {n: json.loads((ROOT / "slides" / f"{n:02}.json").read_text(encoding="utf-8"))
             for n in PAGES}
    parts = (ROOT / "parts.txt").read_text(encoding="utf-8").splitlines()
    OUTPUT.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUTPUT.parent) as tmp:
        path = Path(tmp) / NAME
        with ZipFile(path, "w") as deck:
            for part in parts:
                # Preserve ordering and metadata so unchanged inputs give a repeatable package.
                info = ZipInfo(part, (2012, 7, 2, 9, 52, 14))
                info.create_system = 0
                info.internal_attr = 0 if info.is_dir() else 1
                info.external_attr = 16 if info.is_dir() else 32
                info.extract_version = 10 if info.is_dir() else 20
                info.compress_type = ZIP_STORED if info.is_dir() else ZIP_DEFLATED
                deck.writestr(info, read_part(part, pages))
        check(path, pages)
        path.replace(OUTPUT)
    print(f"已生成并校验 29 页、29 组备注和 5 个视频文件。\n{OUTPUT}")


if __name__ == "__main__":
    main()

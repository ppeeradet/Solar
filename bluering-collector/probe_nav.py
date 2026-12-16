"""Read-only navigation probe:
1) on the Day chart, tap '<' (previous day), read title/total/date, tap '>' to return.
2) press Back once to see the parent screen (looking for per-panel data), dump it, then return to Home135.
"""
import os, time, re
import xml.etree.ElementTree as ET
import uiautomator2 as u2

d = u2.connect("127.0.0.1:6610")
PKG = "th.co.bluering.user"
assert d.app_current()["package"] == PKG
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out", "nav-" + time.strftime("%H%M%S"))
os.makedirs(OUT, exist_ok=True)
B = lambda s: tuple(map(int, re.findall(r"\d+", s)))

def dump(tag):
    xml = d.dump_hierarchy(compressed=False)
    open(f"{OUT}/hier-{tag}.xml", "w", encoding="utf-8").write(xml)
    d.screenshot(f"{OUT}/screen-{tag}.png")
    return list(ET.fromstring(xml).iter("node"))

def card(ns):
    t = [n.get("text") for n in ns if n.get("text") and B(n.get("bounds"))[0] == 48 and 640 < B(n.get("bounds"))[1] < 760]
    date = [n.get("text") for n in ns if re.search(r"\d{4}$", n.get("text") or "") and B(n.get("bounds"))[1] in range(700, 720)]
    return t, date[:1]

def find_click(ns, desc):
    for n in ns:
        if n.get("clickable") == "true" and n.get("content-desc") == desc:
            x1, y1, x2, y2 = B(n.get("bounds")); return (x1 + x2) // 2, (y1 + y2) // 2
    raise SystemExit(f"element {desc!r} not found; stopping")

d.swipe(360, 1100, 360, 500, duration=0.4); time.sleep(1.5)
ns = dump("day0"); print("today    :", card(ns))
d.click(*find_click(ns, "")); time.sleep(3)          # '<' previous day
ns = dump("day-1"); print("yesterday:", card(ns))
d.click(*find_click(ns, "")); time.sleep(3)          # '>' back to today
ns = dump("day0b"); print("back     :", card(ns))
d.swipe(360, 400, 360, 1150, duration=0.3); time.sleep(1)

d.press("back"); time.sleep(3)
ns = dump("parent")
print("parent activity:", d.app_current())
for n in ns:
    t = (n.get("text") or n.get("content-desc") or "").strip()
    if t and not all(ord(c) >= 0xE000 for c in t):
        print("  ", n.get("bounds"), n.get("clickable"), t)
print("saved to", OUT)

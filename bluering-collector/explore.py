"""Step-1 exploration (approved one-time tap pass, 2026-12-16):
 a) put the Day chart card back to the Solar (sun) metric
 b) open 'Array' in the site diagram, record it, go Back
 c) Back to site list, open bottom tabs 'แพ็คเกจ & บิล' and 'โปรไฟล์' (view only), record, return to Home135
Only navigation taps; nothing inside those pages is tapped. Records go to out/explore-*/"""
import os, time, re, sys
import xml.etree.ElementTree as ET
import uiautomator2 as u2

d = u2.connect("127.0.0.1:6610")
PKG = "th.co.bluering.user"
assert d.app_current()["package"] == PKG
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out", "explore-" + time.strftime("%H%M%S"))
os.makedirs(OUT, exist_ok=True)
B = lambda s: tuple(map(int, re.findall(r"\d+", s)))
SUN = {"", ""}


def dump(tag):
    xml = d.dump_hierarchy(compressed=False)
    open(f"{OUT}/{tag}.xml", "w", encoding="utf-8").write(xml)
    d.screenshot(f"{OUT}/{tag}.png")
    ns = list(ET.fromstring(xml).iter("node"))
    print(f"=== {tag}  ({d.app_current().get('activity')})")
    for n in ns:
        t = (n.get("text") or n.get("content-desc") or "").strip()
        if t and not all(ord(c) >= 0xE000 for c in t):
            print("  ", n.get("bounds"), "C" if n.get("clickable") == "true" else " ", t[:90])
    return ns


def center(n):
    x1, y1, x2, y2 = B(n.get("bounds")); return (x1 + x2) // 2, (y1 + y2) // 2


def find(ns, pred):
    return next((n for n in ns if pred(n)), None)


# a) sun icon
for _ in range(3):
    ns = list(ET.fromstring(d.dump_hierarchy(compressed=False)).iter("node"))
    n = find(ns, lambda n: n.get("clickable") == "true" and n.get("content-desc") in SUN and B(n.get("bounds"))[3] <= 1270)
    if n is not None:
        d.click(*center(n)); time.sleep(2); break
    d.swipe(360, 1100, 360, 700, duration=0.4); time.sleep(1.2)
ns = dump("a-chart-sun")
print("chart title now:", [n.get("text") for n in ns if n.get("text") in ("Solar Produced", "Home Usage", "Net Grid", "You've Saved")])
for _ in range(3):
    d.swipe(360, 400, 360, 1150, duration=0.3); time.sleep(0.4)
time.sleep(1)

# b) Array
ns = dump("b0-top")
arr = find(ns, lambda n: n.get("clickable") == "true" and B(n.get("bounds"))[1] in range(95, 125) and 300 < B(n.get("bounds"))[0] < 340)
if arr is None:
    arr = find(ns, lambda n: n.get("text") == "Array")
if arr is not None:
    d.click(*center(arr)); time.sleep(4)
    dump("b1-array")
    for i in range(2):  # array page may scroll
        d.swipe(360, 1000, 360, 450, duration=0.4); time.sleep(1.5)
        dump(f"b2-array-scroll{i}")
    if d(text="Home135").exists and d(text="Produced").exists:
        print("Array tap did not navigate")
    else:
        d.press("back"); time.sleep(3)
dump("b3-after-back")

# c) bottom tabs on site list
if d(text="Produced").exists:
    d.press("back"); time.sleep(3)
for label in ("แพ็คเกจ & บิล", "โปรไฟล์"):
    t = d(text=label)
    if not t.exists:
        print("tab not found:", label); continue
    t.click(); time.sleep(4)
    dump(f"c-{label.split()[0]}")
    d.swipe(360, 1000, 360, 450, duration=0.4); time.sleep(1.5)
    dump(f"c-{label.split()[0]}-scroll")
d(text="หน้าแรก").click(); time.sleep(3)
d(descriptionStartsWith="Home135, ").click(); time.sleep(4)
dump("z-back-home135")
print("saved to", OUT)

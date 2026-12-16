"""Read-only: swipe the BlueRing home page down step by step, dumping text + screenshot each step,
then swipe back up. Only swipes (no taps). Output in ./out/scroll-*/"""
import os, time, sys
import xml.etree.ElementTree as ET
import uiautomator2 as u2

d = u2.connect("127.0.0.1:6610")
assert d.app_current()["package"] == "th.co.bluering.user", "BlueRing not in foreground"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out", "scroll-" + time.strftime("%H%M%S"))
os.makedirs(OUT, exist_ok=True)
steps = int(sys.argv[1]) if len(sys.argv) > 1 else 4

def texts(xml):
    out = []
    for n in ET.fromstring(xml).iter("node"):
        t = (n.get("text") or "").strip() or (n.get("content-desc") or "").strip()
        if t and not all(0xE000 <= ord(c) <= 0xF8FF or ord(c) >= 0xF0000 for c in t):  # skip icon glyphs
            out.append(f"{n.get('bounds')} {t}")
    return out

seen = set()
for i in range(steps + 1):
    xml = d.dump_hierarchy(compressed=False)
    open(f"{OUT}/hier-{i}.xml", "w", encoding="utf-8").write(xml)
    d.screenshot(f"{OUT}/screen-{i}.png")
    lines = texts(xml)
    print(f"--- step {i} ---")
    for l in lines:
        key = l.split(" ", 1)[1]
        print(("  " if key in seen else "+ ") + l)
        seen.add(key)
    if i < steps:
        d.swipe(360, 1100, 360, 500, duration=0.4)  # drag inside content; no tap
        time.sleep(1.5)

for _ in range(steps + 1):  # restore to top
    d.swipe(360, 400, 360, 1150, duration=0.3)
    time.sleep(0.4)
print("saved to", OUT)

"""Read-only view switching: on the Day chart card, tap each metric icon (sun/home/grid/piggy),
read the title + daily total + bar heights, then return to the sun icon and scroll back up.
Only taps the chart's metric-toggle icons (view switch, no settings)."""
import os, time, re
import xml.etree.ElementTree as ET
import uiautomator2 as u2

d = u2.connect("127.0.0.1:6610")
assert d.app_current()["package"] == "th.co.bluering.user"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out", "metrics-" + time.strftime("%H%M%S"))
os.makedirs(OUT, exist_ok=True)

def B(s):
    return tuple(map(int, re.findall(r"\d+", s)))

def nodes(xml):
    return list(ET.fromstring(xml).iter("node"))

def chart_card(xml):
    ns = nodes(xml)
    title = next((n for n in ns if (n.get("text") or "") in
                  ("Solar Produced", "Consumed", "Grid", "Saving") or
                  re.match(r"^[A-Za-z ]+$", n.get("text") or "") and B(n.get("bounds"))[0] == 48 and
                  B(n.get("bounds"))[1] in range(640, 700)), None)
    # summary = text node just under the title at left
    vals = [n.get("text") for n in ns if n.get("text") and B(n.get("bounds"))[0] == 48 and 695 < B(n.get("bounds"))[1] < 760]
    date = [n.get("text") for n in ns if n.get("clickable") == "true" and re.search(r"25\d\d|20\d\d", n.get("content-desc") or "")]
    axis = {}
    for n in ns:
        t = n.get("text") or ""
        m = re.fullmatch(r"(-?[\d.]+) (k?W)", t)
        if m and B(n.get("bounds"))[0] < 130:
            x1, y1, x2, y2 = B(n.get("bounds"))
            axis[(y1 + y2) / 2] = float(m.group(1)) * (1 if m.group(2) == "kW" else 0.001)
    bars = []
    for n in ns:
        x1, y1, x2, y2 = B(n.get("bounds"))
        if n.get("clickable") == "true" and (x2 - x1) <= 4 and y2 - y1 > 0 and y1 > 760:
            bars.append((x1, y1, y2))
    return title.get("text") if title is not None else None, vals, date, axis, bars

def bar_values(axis, bars):
    if len(axis) < 2:
        return []
    (ya, va), (yb, vb) = sorted(axis.items())[0], sorted(axis.items())[-1]
    per_px = (va - vb) / (yb - ya)  # kW per pixel (y grows downward)
    base = yb + vb / per_px if per_px else yb  # y of 0 kW
    out = []
    for x, top, bot in sorted(bars):
        if bot - top <= 8 and abs(bot - (base)) > 2 and top >= base - 1:  # axis tick stubs below baseline
            continue
        out.append((x, round((bot - top) * per_px, 3)))
    return out

d.swipe(360, 1100, 360, 500, duration=0.4); time.sleep(1.5)
xml = d.dump_hierarchy(compressed=False)
icons = [n for n in nodes(xml) if n.get("clickable") == "true" and B(n.get("bounds"))[1] in range(640, 700)
         and B(n.get("bounds"))[0] >= 450]
icons.sort(key=lambda n: B(n.get("bounds"))[0])
print("metric icons:", [n.get("bounds") for n in icons])
assert len(icons) == 4, "unexpected layout; stopping without tapping"

names = ["sun", "home", "grid", "piggy"]
for name, ic in zip(names + ["sun"], icons + [icons[0]]):
    x1, y1, x2, y2 = B(ic.get("bounds"))
    d.click((x1 + x2) // 2, (y1 + y2) // 2); time.sleep(2.5)
    xml = d.dump_hierarchy(compressed=False)
    open(f"{OUT}/hier-{name}.xml", "w", encoding="utf-8").write(xml)
    d.screenshot(f"{OUT}/screen-{name}.png")
    title, vals, date, axis, bars = chart_card(xml)
    print(f"[{name}] title={title} values={vals} date={date} axis={sorted(axis.values())}")
    bv = bar_values(axis, bars)
    print(f"   {len(bv)} bars (x, kW):", bv)

d.swipe(360, 400, 360, 1150, duration=0.3); time.sleep(0.5)
d.swipe(360, 400, 360, 1150, duration=0.3)
print("saved to", OUT)

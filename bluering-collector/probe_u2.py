"""Read-only probe: dump BlueRing UI hierarchy via uiautomator2 (no idle wait) + screenshot.
Does not tap or change anything. Output goes to ./out/
"""
import os, sys, time, re
import xml.etree.ElementTree as ET
import uiautomator2 as u2

SERIAL = "127.0.0.1:6610"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
os.makedirs(OUT, exist_ok=True)

d = u2.connect(SERIAL)
print("device:", d.info.get("productName"), "| current app:", d.app_current())

ts = time.strftime("%Y%m%d-%H%M%S")
t0 = time.time()
xml = d.dump_hierarchy(compressed=False, pretty=True)  # u2 3.x does not wait for idle
print(f"dump ok in {time.time()-t0:.1f}s, {len(xml)} chars")
open(os.path.join(OUT, f"hier-{ts}.xml"), "w", encoding="utf-8").write(xml)
d.screenshot(os.path.join(OUT, f"screen-{ts}.png"))

root = ET.fromstring(xml)
rows = []
for n in root.iter("node"):
    txt = (n.get("text") or "").strip()
    desc = (n.get("content-desc") or "").strip()
    if txt or desc:
        rows.append((n.get("bounds"), n.get("class", "").split(".")[-1], n.get("resource-id", ""), txt, desc))
print(f"{len(rows)} nodes with text/desc")
for r in rows:
    print(" | ".join(r))

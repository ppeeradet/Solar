"""BlueRing screen reader (BlueStacks + uiautomator2). Read-only towards app settings.

Reads:
  * live power (Solar / Home / Grid, W) + derived grid direction (buy/sell)       -> read_interval()
  * today's cumulative card (Produced kWh, Consumed kWh, Self-powered %)          -> read_interval()
  * closed daily totals for a day: Solar Produced, Home Usage, Net Grid, Saved   -> read_daily()
  * per-panel daily energy from the Array page (8 panels, Wh)                     -> read_daily()

Interactions used: vertical swipes, chart metric icons, chart/array date arrows (< >),
the 'Array' label, Back, and (for recovery only) the site card / 'หน้าแรก' tab. Never settings.

CLI:
  python collect.py --no-touch                 live + today card from the current screen only
  python collect.py --interval                 same, but may navigate back to the site page first
  python collect.py --day-offset 1 [--shots]   closed totals + panels for yesterday
"""
import argparse, json, os, re, sys, time, datetime as dt
import xml.etree.ElementTree as ET
import uiautomator2 as u2

SERIAL = "127.0.0.1:6610"
PKG = "th.co.bluering.user"
SITE = "Home135"
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")

# Glyph icons (icon font). Each chart metric icon has a different glyph when selected vs not.
ICONS = {"solar": {"", ""}, "home": {"", ""},
         "grid": {"", ""}, "saved": {"\U000f1679", "\U000f1007"}}
TITLES = {"solar": "Solar Produced", "home": "Home Usage", "grid": "Net Grid", "saved": "You've Saved"}
FIELDS = {"solar": "solar_kwh", "home": "home_kwh", "grid": "net_grid_kwh", "saved": "saved_thb"}
PREV, NEXT = "", ""
TH_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
             "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"]
TH_MONTHS_ABBR = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
                  "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."]
ARRAY_TITLE = "อาร์เรย์"
EN_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august",
             "september", "october", "november", "december"]
HOME_TAB = ("หน้าแรก", "Home")
ARRAY_TOTAL_LABEL = "พลังงานที่ผลิตรวม"
NUM_UNIT = re.compile(r"^(-?[\d,]+(?:\.\d+)?)\s*(kWh|MWh|Wh|kW|W|THB|%)$")


# ---------------------------------------------------------------- helpers
def B(s):
    return tuple(map(int, re.findall(r"\d+", s)))


def desc_is(n, want):
    v = n.get("content-desc")
    return v in want if isinstance(want, (set, frozenset)) else v == want


def snap(d):
    return list(ET.fromstring(d.dump_hierarchy(compressed=False)).iter("node"))


def txt(n):
    return (n.get("text") or "").strip()


def num(s):
    m = NUM_UNIT.match((s or "").replace(" ", " "))
    if not m:
        return None
    v, u = float(m.group(1).replace(",", "")), m.group(2)
    return {"kWh": (v, "kWh"), "MWh": (v * 1000, "kWh"), "Wh": (v / 1000, "kWh"),
            "kW": (v * 1000, "W"), "W": (v, "W"), "THB": (v, "THB"), "%": (v, "%")}[u]


def near(ns, label, max_dy=90, above=False):
    """value text node directly above/below a label (same column)."""
    lab = next((n for n in ns if txt(n) == label), None)
    if lab is None:
        return None
    lx1, ly1, lx2, ly2 = B(lab.get("bounds"))
    best = None
    for n in ns:
        if n is lab or num(txt(n)) is None:
            continue
        x1, y1, x2, y2 = B(n.get("bounds"))
        if x2 < lx1 - 20 or x1 > lx2 + 20:
            continue
        dy = (ly1 - y2) if above else (y1 - ly2)
        if -40 <= dy <= max_dy and (best is None or abs(dy) < best[0]):
            best = (abs(dy), txt(n))
    return best[1] if best else None


def tap_desc(d, ns, desc):
    for n in ns:
        if n.get("clickable") == "true" and desc_is(n, desc):
            x1, y1, x2, y2 = B(n.get("bounds"))
            d.click((x1 + x2) // 2, (y1 + y2) // 2)
            return
    raise RuntimeError(f"control {desc!r} not on screen")


def loading(ns):
    return any("Loading" in txt(n) or "กำลังโหลด" in txt(n) for n in ns)


def wait_for(d, pred, timeout=15.0, stable=2):
    """poll until pred(ns) is truthy and identical on `stable` consecutive reads, with no loading text
    (BlueRing shows a stale/partial total while 'Loading energy data...')."""
    t0, last, same = time.time(), None, 0
    while time.time() - t0 < timeout:
        ns = snap(d)
        r = None if loading(ns) else pred(ns)
        if r and r == last:
            same += 1
            if same >= stable - 1:
                return ns, r
        else:
            same = 0
        last = r
        time.sleep(0.7)
    raise RuntimeError("timed out waiting for a stable, loaded value")


def ensure_visible(d, desc):
    for _ in range(4):
        ns = snap(d)
        if any(desc_is(n, desc) and B(n.get("bounds"))[3] <= 1270 for n in ns):
            return ns
        d.swipe(360, 1100, 360, 600, duration=0.4)
        time.sleep(1.2)
    raise RuntimeError(f"control {desc!r} not found")


def to_top(d, n=3):
    for _ in range(n):
        d.swipe(360, 400, 360, 1150, duration=0.3)
        time.sleep(0.4)


# ---------------------------------------------------------------- screens
def screen_of(ns):
    t = {txt(n) for n in ns}
    if "Produced" in t and "Consumed" in t:
        return "site"
    if ("PV1" in t and "PV2" in t) or ARRAY_TITLE in t:
        return "array"
    if any((n.get("content-desc") or "").startswith(SITE + ", ") for n in ns):
        return "list"
    if any(txt(n) in HOME_TAB and B(n.get("bounds"))[1] > 1150 for n in ns):
        return "tab"
    return "unknown"


def ensure_site(d, allow_nav=True):
    """Get to the Home135 site page (top). Recovers from app closed, site list, Array page, other tabs."""
    for attempt in range(6):
        if d.app_current().get("package") != PKG:
            if not allow_nav:
                raise RuntimeError("BlueRing not in foreground")
            d.app_start(PKG); time.sleep(8)
            continue
        ns = snap(d)
        s = screen_of(ns)
        if s == "site":
            if not any(txt(n) == "Produced" and B(n.get("bounds"))[1] < 700 for n in ns):
                if not allow_nav:
                    raise RuntimeError("site page not at top")
                to_top(d); ns = snap(d)
            return ns
        if not allow_nav:
            raise RuntimeError(f"not on site page (screen={s})")
        if s == "array":
            d.press("back"); time.sleep(2.5)
        elif s == "list":
            n = next(n for n in ns if (n.get("content-desc") or "").startswith(SITE + ", "))
            x1, y1, x2, y2 = B(n.get("bounds")); d.click((x1 + x2) // 2, (y1 + y2) // 2); time.sleep(4)
        elif s == "tab":
            n = next(n for n in ns if txt(n) in HOME_TAB and B(n.get("bounds"))[1] > 1150)
            x1, y1, x2, y2 = B(n.get("bounds")); d.click((x1 + x2) // 2, (y1 + y2) // 2); time.sleep(3)
        else:
            time.sleep(4)  # splash / still loading
            if attempt >= 3:
                d.press("back"); time.sleep(2)
    raise RuntimeError("could not reach the site page")


# ---------------------------------------------------------------- readers
def read_live(ns):
    sol, home, grid = (num(near(ns, k, 50) or "") for k in ("Solar", "Home", "Grid"))
    out = {"solar_w": sol and sol[0], "home_w": home and home[0], "grid_w": grid and grid[0],
           "grid_dir": None, "balance_err_w": None}
    if sol and home and grid:
        s, h, g = sol[0], home[0], grid[0]
        err_buy, err_sell = abs(s + g - h), abs(s - g - h)
        if g == 0:
            out["grid_dir"] = "none"
        elif min(err_buy, err_sell) <= max(60, 0.06 * max(s, h, g)):
            out["grid_dir"] = "buy" if err_buy < err_sell else "sell"
        out["balance_err_w"] = round(min(err_buy, err_sell))
    return out


def read_today(ns):
    p = num(near(ns, "Produced", above=True) or "")
    c = num(near(ns, "Consumed", above=True) or "")
    sp = next((num(txt(n)) for n in ns if re.fullmatch(r"\d+(\.\d+)?%", txt(n))), None)
    return {"produced_kwh": p and p[0], "consumed_kwh": c and c[0], "self_powered_pct": sp and sp[0]}


def chart_state(ns):
    tnode = next((n for n in ns if txt(n) in TITLES.values() and B(n.get("bounds"))[0] <= 60), None)
    title = txt(tnode) if tnode is not None else None
    total = None
    if tnode is not None:
        tx1, ty1, tx2, ty2 = B(tnode.get("bounds"))
        total = next((txt(n) for n in ns if num(txt(n)) and B(n.get("bounds"))[0] <= 60
                      and 0 <= B(n.get("bounds"))[1] - ty2 < 60), None)
    date = next((txt(n) for n in ns if parse_date(txt(n)) and " - " not in txt(n)), None)
    return title, total, date


def parse_date(s):
    m = re.match(r"(\d{1,2})\s+(\S+)\s+(\d{4})", s or "")
    if not m:
        return None
    mon = m.group(2)
    en = [i for i, e in enumerate(EN_MONTHS) if len(mon) >= 3 and e.startswith(mon.lower().rstrip("."))]
    if en:
        mi = en[0]
    elif mon in TH_MONTHS:
        mi = TH_MONTHS.index(mon)
    elif mon in TH_MONTHS_ABBR:
        mi = TH_MONTHS_ABBR.index(mon)
    else:
        return None
    y = int(m.group(3))
    y = y - 543 if y > 2400 else y
    return dt.date(y, mi + 1, int(m.group(1))).isoformat()


def check_balance(day):
    """Home usage = Solar produced + Net grid (import +, export -)."""
    s, h, g = day.get("solar_kwh"), day.get("home_kwh"), day.get("net_grid_kwh")
    if None in (s, h, g):
        return "incomplete"
    day["balance_err_kwh"] = round(s + g - h, 3)
    return "ok" if abs(s + g - h) <= max(0.05, 0.01 * h) else "suspect"


def array_state(ns):
    """parse the Array page: (date, total_kwh, {serial: {"PV1": kWh, "PV2": kWh}})"""
    dnode = next((n for n in ns if parse_date(txt(n))), None)
    date = parse_date(txt(dnode)) if dnode is not None else None
    tile_top = min([B(n.get("bounds"))[1] for n in ns if txt(n) in ("PV1", "PV2")] or [9999]) - 120
    total = None
    if dnode is not None:
        dy = B(dnode.get("bounds"))[1]
        cand = [n for n in ns if num(txt(n)) and num(txt(n))[1] == "kWh" and B(n.get("bounds"))[0] < 100
                and dy <= B(n.get("bounds"))[1] < tile_top]
        total = num(txt(cand[0])) if cand else None
    serials = []
    for n in ns:
        t = txt(n)
        if re.fullmatch(r"[A-Z]{2}[0-9A-F]{9}", t):
            x1, y1, x2, y2 = B(n.get("bounds"))
            serials.append((t, x1, y1))
    pvs = [(txt(n), B(n.get("bounds"))) for n in ns if txt(n) in ("PV1", "PV2")]
    panels = {}
    for label, (px1, py1, px2, py2) in pvs:
        # tile value: number node + unit node just above the PV label, same tile column
        val = unit = None
        for n in ns:
            x1, y1, x2, y2 = B(n.get("bounds"))
            if abs((x1 + x2) / 2 - (px1 + px2) / 2) > 40 or not (py1 - 160 < y1 < py1):
                continue
            t = txt(n)
            if re.fullmatch(r"[\d,]+(\.\d+)?", t):
                val = float(t.replace(",", ""))
            elif t in ("Wh", "kWh", "MWh"):
                unit = t
        if val is None or unit is None:
            continue
        kwh = val * {"Wh": 0.001, "kWh": 1, "MWh": 1000}[unit]
        # owner = nearest serial label below the tile, in the same half of the screen
        own = [s for s in serials if (s[1] < 360) == ((px1 + px2) / 2 < 360) and 0 < s[2] - py2 < 90]
        if not own:
            continue
        panels.setdefault(own[0][0], {})[label] = round(kwh, 4)
    return date, total and total[0], panels


def array_ok(st):
    date, total, panels = st
    vals = [v for p in panels.values() for v in p.values()]
    return bool(date and total is not None and len(panels) == 4 and len(vals) == 8)


def read_array(d, target_date, shot=lambda n: None):
    """Open the Array page from the site page, go to target_date, read 8 panels. Leaves on site page."""
    ns = ensure_site(d)
    lab = next((n for n in ns if txt(n) == "Array"), None)
    if lab is None:
        raise RuntimeError("'Array' label not found")
    lx1, ly1, lx2, ly2 = B(lab.get("bounds"))
    d.click((lx1 + lx2) // 2, (ly1 + ly2) // 2)
    try:
        ns, st = wait_for(d, lambda s: (lambda a: a if array_ok(a) else None)(array_state(s)), timeout=20)
        for _ in range(10):
            if st[0] == target_date:
                break
            before = st[0]
            tap_desc(d, ns, PREV if st[0] > target_date else NEXT)
            ns, st = wait_for(d, lambda s: (lambda a: a if array_ok(a) and a[0] != before else None)(array_state(s)),
                              timeout=20)
        if st[0] != target_date:
            raise RuntimeError(f"array page: could not reach {target_date} (at {st[0]})")
        shot("array")
        date, total, panels = st
        psum = round(sum(v for p in panels.values() for v in p.values()), 4)
        return {"array_date": date, "array_total_kwh": total, "panels": panels, "panel_sum_kwh": psum,
                # each tile is rounded to 10 Wh -> allow 8 x 5 Wh
                "array_quality": "ok" if abs(psum - total) <= 0.045 else "suspect"}
    finally:
        if screen_of(snap(d)) == "array":
            d.press("back"); time.sleep(2.5)


def read_interval(d, allow_nav=True):
    ns = ensure_site(d, allow_nav=allow_nav)
    return {"read_at": dt.datetime.now().astimezone().isoformat(timespec="seconds"),
            "site": SITE, "live": read_live(ns), "today_card": read_today(ns)}


def read_daily(d, day_offset=1, shot=lambda n: None, with_array=True):
    """Closed totals for today-minus-offset from the Day chart (+ Array panels). Restores the view."""
    rec = {"read_at": dt.datetime.now().astimezone().isoformat(timespec="seconds"), "site": SITE,
           "offset": day_offset}
    errors, moved = [], 0
    ensure_site(d)
    try:
        ns = ensure_visible(d, PREV)
        for _ in range(day_offset):
            before = chart_state(ns)[2]
            tap_desc(d, ns, PREV); moved += 1
            ns, _ = wait_for(d, lambda s: (lambda dd: dd if dd not in (None, before) else None)(chart_state(s)[2]))
        for key in ("solar", "home", "grid", "saved"):
            ns = ensure_visible(d, ICONS[key])
            tap_desc(d, ns, ICONS[key])
            ns, (title, total, date) = wait_for(
                d, lambda s: (lambda st: st if st[0] == TITLES[key] and st[1] else None)(chart_state(s)))
            shot(key)
            v = num(total)
            rec[FIELDS[key]] = v and v[0]
            rec["date"] = parse_date(date)
        rec["quality"] = check_balance(rec)
    except Exception as e:
        errors.append(f"chart: {e}")
    try:  # restore chart: today + Solar
        for _ in range(moved):
            ns = ensure_visible(d, NEXT); tap_desc(d, ns, NEXT); time.sleep(1.5)
        ns = ensure_visible(d, ICONS["solar"]); tap_desc(d, ns, ICONS["solar"]); time.sleep(1)
    except Exception as e:
        errors.append(f"restore: {e}")
    to_top(d)
    if with_array and rec.get("date"):
        try:
            rec.update(read_array(d, rec["date"], shot))
        except Exception as e:
            errors.append(f"array: {e}")
        try:
            ensure_site(d)
        except Exception as e:
            errors.append(f"return: {e}")
    if errors:
        rec["errors"] = errors
    return rec


# ---------------------------------------------------------------- interval energy (deltas)
def add_deltas(rec, prev):
    """Energy in the interval since `prev` from today's cumulative card.
    - same local date: delta = cur - prev (a drop -> flag 'reset', delta None)
    - new date (midnight reset): delta = cur (energy since 00:00); if the card still shows
      yesterday's (non-decreasing, shortly after midnight) values -> flag 'stale', delta None
    """
    cur_t = dt.datetime.fromisoformat(rec["read_at"])
    tc = rec["today_card"]
    rec["date"] = cur_t.date().isoformat()
    out = {"interval_min": None, "d_produced_kwh": None, "d_consumed_kwh": None, "delta_flag": "first"}
    if prev and prev.get("today_card"):
        pt = dt.datetime.fromisoformat(prev["read_at"])
        ptc = prev["today_card"]
        out["interval_min"] = round((cur_t - pt).total_seconds() / 60, 1)
        keys = (("produced_kwh", "d_produced_kwh"), ("consumed_kwh", "d_consumed_kwh"))
        if out["interval_min"] > 60:
            out["delta_flag"] = "gap"  # still compute, but it spans more than one slot
        else:
            out["delta_flag"] = "ok"
        if cur_t.date() == pt.date():
            for k, dk in keys:
                if tc.get(k) is None or ptc.get(k) is None:
                    out["delta_flag"] = "missing"
                elif tc[k] + 0.005 < ptc[k]:
                    out["delta_flag"] = "reset"
                else:
                    out[dk] = round(max(0.0, tc[k] - ptc[k]), 3)
            if out["delta_flag"] == "reset":
                out["d_produced_kwh"] = out["d_consumed_kwh"] = None
        else:
            midnight = dt.datetime.combine(cur_t.date(), dt.time(0), cur_t.tzinfo)
            stale = all(tc.get(k) is not None and ptc.get(k) is not None and tc[k] >= ptc[k] for k, _ in keys) \
                and (cur_t - midnight) < dt.timedelta(minutes=45) and (tc.get("consumed_kwh") or 0) > 0.5
            if stale:
                out["delta_flag"] = "stale"
            else:
                out["delta_flag"] = "midnight" if out["delta_flag"] == "ok" else out["delta_flag"]
                for k, dk in keys:
                    out[dk] = tc.get(k)  # energy since 00:00 (the tail of yesterday is in Dell_Daily)
    rec["energy"] = out
    return rec


def last_jsonl(name, pred=lambda r: True):
    p = os.path.join(DATA, name)
    if not os.path.exists(p):
        return None
    last = None
    with open(p, encoding="utf-8") as f:
        for line in f:
            try:
                r = json.loads(line)
            except ValueError:
                continue
            if pred(r):
                last = r
    return last


def append_jsonl(name, rec):
    os.makedirs(DATA, exist_ok=True)
    with open(os.path.join(DATA, name), "a", encoding="utf-8") as f:
        f.write(json.dumps(rec, ensure_ascii=False) + "\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--day-offset", type=int, default=None, help="closed totals for today-N (1 = yesterday)")
    ap.add_argument("--interval", action="store_true", help="live + today card (navigates to site page if needed)")
    ap.add_argument("--no-touch", action="store_true", help="live + today card from the current screen only")
    ap.add_argument("--no-array", action="store_true")
    ap.add_argument("--shots", action="store_true", help="save screenshots to out/verify-*/")
    ap.add_argument("--no-save", action="store_true", help="print only, don't append to data/")
    a = ap.parse_args()

    d = u2.connect(SERIAL)
    shot = lambda n: None
    if a.shots:
        sd = os.path.join(HERE, "out", "verify-" + time.strftime("%Y%m%d-%H%M%S"))
        os.makedirs(sd)
        shot = lambda n: d.screenshot(os.path.join(sd, n + ".png"))

    if a.day_offset is not None:
        rec = read_daily(d, a.day_offset, shot, with_array=not a.no_array)
        name = "daily.jsonl"
    else:
        rec = read_interval(d, allow_nav=not a.no_touch)
        shot("top")
        rec = add_deltas(rec, last_jsonl("interval.jsonl", lambda r: r.get("today_card")))
        name = "interval.jsonl"
    print(json.dumps(rec, ensure_ascii=False, indent=2))
    if not a.no_save:
        append_jsonl(name, rec)
    sys.exit(1 if rec.get("errors") else 0)


if __name__ == "__main__":
    main()

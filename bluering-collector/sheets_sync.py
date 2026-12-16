"""Sync local readings to the collector's OWN tabs in BlueRing_Solar_Daily_Data.

HARD RULE: writes only to tabs whose name starts with "Dell_" (see _own()).
MacroDroid's tabs (Daily_Data, Panel_Mapping, Daily_Analytics, ...) are read-only here:
Daily_Data is only read to compare MacroDroid's array_total_kwh with our solar total.

Credentials (not in git), first one found is used:
  secrets/service_account.json   service-account key (share the spreadsheet + Drive folder with its email, Editor)
  secrets/token.json             authorized-user token (google-auth JSON with refresh_token)
"""
import json, os, datetime as dt

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
SECRETS = os.path.join(HERE, "secrets")
CFG = json.load(open(os.path.join(HERE, "config.json"), encoding="utf-8"))
SID = CFG["spreadsheet_id"]
SCOPES = ["https://www.googleapis.com/auth/spreadsheets", "https://www.googleapis.com/auth/drive"]
API = "https://sheets.googleapis.com/v4/spreadsheets/" + SID

INTERVAL_HEADER = ["read_at", "date", "time", "solar_w", "home_w", "grid_w", "grid_dir", "balance_err_w",
                   "today_produced_kwh", "today_consumed_kwh", "self_powered_pct",
                   "interval_min", "d_produced_kwh", "d_consumed_kwh", "delta_flag", "status"]
DAILY_HEADER = (["date", "site_id", "solar_produced_kwh", "home_usage_kwh", "net_grid_kwh", "savings_thb",
                 "quality", "balance_err_kwh", "array_total_kwh"]
                + [f"panel_{i:02d}_wh" for i in range(1, 9)]
                + ["panel_sum_wh", "array_quality", "solar_minus_array_kwh",
                   "md_array_total_kwh", "solar_minus_md_array_kwh", "md_compare", "flags", "read_at"])


def _own(tab):
    if not tab.startswith("Dell_"):
        raise PermissionError(f"refusing to write to non-Dell tab {tab!r}")
    return tab


def credentials():
    sa = os.path.join(SECRETS, "service_account.json")
    tok = os.path.join(SECRETS, "token.json")
    if os.path.exists(sa):
        from google.oauth2 import service_account
        return service_account.Credentials.from_service_account_file(sa, scopes=SCOPES)
    if os.path.exists(tok):
        from google.oauth2.credentials import Credentials
        from google.auth.transport.requests import Request
        c = Credentials.from_authorized_user_file(tok, SCOPES)
        if not c.valid and c.refresh_token:
            c.refresh(Request())
            open(tok, "w", encoding="utf-8").write(c.to_json())
        return c
    return None


def session():
    c = credentials()
    if c is None:
        return None
    from google.auth.transport.requests import AuthorizedSession
    return AuthorizedSession(c)


# ------------------------------------------------------------------ row builders (also used for manual sync)
def _blank(v):
    return "" if v is None else v


def interval_row(r):
    lv, tc, en = r.get("live", {}), r.get("today_card", {}), r.get("energy", {})
    t = dt.datetime.fromisoformat(r["read_at"])
    status = "error: " + "; ".join(r["errors"]) if r.get("errors") else "ok"
    return [r["read_at"], t.date().isoformat(), t.strftime("%H:%M"),
            _blank(lv.get("solar_w")), _blank(lv.get("home_w")), _blank(lv.get("grid_w")),
            _blank(lv.get("grid_dir")), _blank(lv.get("balance_err_w")),
            _blank(tc.get("produced_kwh")), _blank(tc.get("consumed_kwh")), _blank(tc.get("self_powered_pct")),
            _blank(en.get("interval_min")), _blank(en.get("d_produced_kwh")), _blank(en.get("d_consumed_kwh")),
            _blank(en.get("delta_flag")), status]


def daily_row(r, md_array=None):
    panels = r.get("panels") or {}
    pw = []
    for serial, ch in CFG["panel_order"]:
        v = panels.get(serial, {}).get(ch)
        pw.append("" if v is None else round(v * 1000))
    solar, arr = r.get("solar_kwh"), r.get("array_total_kwh")
    flags = []
    if r.get("quality") not in (None, "ok"):
        flags.append(f"balance {r.get('quality')}")
    if r.get("array_quality") not in (None, "ok"):
        flags.append(f"panels {r.get('array_quality')}")
    s_minus_a = round(solar - arr, 3) if solar is not None and arr is not None else ""
    if s_minus_a != "" and abs(s_minus_a) > CFG["compare_threshold_kwh"]:
        flags.append(f"own array {arr} vs solar {solar}")
    md_diff, md_cmp = "", "pending"
    if md_array is not None and solar is not None:
        md_diff = round(solar - md_array, 3)
        md_cmp = "MISMATCH" if abs(md_diff) > CFG["compare_threshold_kwh"] else "ok"
        if md_cmp == "MISMATCH":
            flags.append(f"MacroDroid array {md_array} vs solar {solar}")
    if r.get("errors"):
        flags.append("errors: " + "; ".join(r["errors"]))
    psum = round(r["panel_sum_kwh"] * 1000) if r.get("panel_sum_kwh") is not None else ""
    return ([r.get("date"), r.get("site", "Home135"), _blank(solar), _blank(r.get("home_kwh")),
             _blank(r.get("net_grid_kwh")), _blank(r.get("saved_thb")), _blank(r.get("quality")),
             _blank(r.get("balance_err_kwh")), _blank(arr)] + pw
            + [psum, _blank(r.get("array_quality")), s_minus_a, _blank(md_array), md_diff, md_cmp,
               "; ".join(flags), r.get("read_at")])


# ------------------------------------------------------------------ local data
def _jsonl(name):
    p = os.path.join(DATA, name)
    if not os.path.exists(p):
        return []
    out = []
    for line in open(p, encoding="utf-8"):
        try:
            out.append(json.loads(line))
        except ValueError:
            pass
    return out


def best_daily():
    """latest good record per date (ok chart quality preferred, then newest)."""
    best = {}
    for r in _jsonl("daily.jsonl"):
        if not r.get("date") or r.get("solar_kwh") is None:
            continue
        cur = best.get(r["date"])
        score = (r.get("quality") == "ok", r.get("array_quality") == "ok", r["read_at"])
        if cur is None or score >= cur[0]:
            best[r["date"]] = (score, r)
    return {k: v[1] for k, v in best.items()}


def _state():
    p = os.path.join(DATA, "sync_state.json")
    return json.load(open(p, encoding="utf-8")) if os.path.exists(p) else {}


def _save_state(s):
    json.dump(s, open(os.path.join(DATA, "sync_state.json"), "w", encoding="utf-8"), indent=1)


# ------------------------------------------------------------------ sheets API
def _get(s, rng):
    r = s.get(API + "/values/" + rng)
    r.raise_for_status()
    return r.json().get("values", [])


def _ensure_tab(s, tab, header):
    _own(tab)
    meta = s.get(API, params={"fields": "sheets.properties.title"}).json()
    titles = [x["properties"]["title"] for x in meta.get("sheets", [])]
    if tab not in titles:
        s.post(API + ":batchUpdate", json={"requests": [{"addSheet": {"properties": {
            "title": tab, "gridProperties": {"frozenRowCount": 1}}}}]}).raise_for_status()
    first = _get(s, f"{tab}!1:1")
    if not first or first[0] != header:
        s.put(API + f"/values/{tab}!A1", params={"valueInputOption": "RAW"},
              json={"values": [header]}).raise_for_status()


def _append(s, tab, rows):
    _own(tab)
    if rows:
        s.post(API + f"/values/{tab}!A1:append", params={"valueInputOption": "RAW", "insertDataOption": "INSERT_ROWS"},
               json={"values": rows}).raise_for_status()


def macrodroid_array(s):
    """{date: array_total_kwh} read-only from MacroDroid's Daily_Data."""
    vals = _get(s, CFG["macrodroid_daily_tab"] + "!A:H")
    if not vals:
        return {}
    h = vals[0]
    di, ai = h.index("date"), h.index("array_total_kwh")
    out = {}
    for row in vals[1:]:
        if len(row) > ai and row[ai] not in ("", None):
            try:
                out[row[di]] = float(row[ai])
            except ValueError:
                pass
    return out


def sync():
    """returns dict summary; raises on API errors. No-op if no credentials."""
    s = session()
    if s is None:
        return {"status": "no-credentials"}
    st = _state()
    it, dtab = CFG["interval_tab"], CFG["daily_tab"]
    _ensure_tab(s, it, INTERVAL_HEADER)
    _ensure_tab(s, dtab, DAILY_HEADER)

    # interval: append everything newer than the last synced read_at
    last = st.get("interval_last", "")
    new = [r for r in _jsonl("interval.jsonl") if r.get("read_at", "") > last and r.get("live")]
    _append(s, it, [interval_row(r) for r in new])
    if new:
        st["interval_last"] = new[-1]["read_at"]

    # daily: upsert by date (re-evaluated so a late MacroDroid row updates md_compare)
    md = macrodroid_array(s)
    existing = _get(s, f"{dtab}!A:A")
    rowno = {row[0]: i + 1 for i, row in enumerate(existing) if row}
    upd = 0
    for date, r in sorted(best_daily().items()):
        row = daily_row(r, md.get(date))
        key = f"{date}|{json.dumps(row[:-1])}"
        if st.get("daily_sent", {}).get(date) == key:
            continue
        if date in rowno:
            s.put(API + f"/values/{dtab}!A{rowno[date]}", params={"valueInputOption": "RAW"},
                  json={"values": [row]}).raise_for_status()
        else:
            _append(s, dtab, [row])
            existing.append([date]); rowno[date] = len(existing)
        st.setdefault("daily_sent", {})[date] = key
        upd += 1
    st["last_sync"] = dt.datetime.now().astimezone().isoformat(timespec="seconds")
    _save_state(st)
    return {"status": "ok", "interval_rows": len(new), "daily_rows": upd}


def update_drive_file(file_id, path, mime="text/markdown"):
    s = session()
    if s is None:
        return False
    with open(path, "rb") as f:
        r = s.patch(f"https://www.googleapis.com/upload/drive/v3/files/{file_id}",
                    params={"uploadType": "media"}, data=f.read(), headers={"Content-Type": mime})
    r.raise_for_status()
    return True


if __name__ == "__main__":
    print(json.dumps(sync(), ensure_ascii=False))

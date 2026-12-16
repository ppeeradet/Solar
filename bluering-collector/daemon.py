"""BlueRing collector daemon - plain Python, runs on its own (started by Task Scheduler at logon,
and re-started by the same task every 15 min if it is not running).

Every 15 minutes (:00 :15 :30 :45):
  * make sure BlueStacks + BlueRing are up (launch / relaunch if closed), read live Solar/Home/Grid,
    direction, today's cumulative Produced/Consumed/Self-powered, energy delta since previous reading
  * after `daily_after_hour` (06:00): read closed daily totals + 8 panels for every missing day
    (yesterday and back `backfill_days`)
  * sync to own Sheet tabs (Dell_Interval / Dell_Daily) if Google credentials exist
  * write STATUS.md, log to logs/collector.log; publish STATUS.md/NOTES.md (Drive, GitHub) when possible

Single instance: an exclusive lock on data/daemon.lock.
"""
import json, logging, logging.handlers, msvcrt, os, subprocess, sys, time, traceback, datetime as dt

HERE = os.path.dirname(os.path.abspath(__file__))
os.chdir(HERE)
CFG = json.load(open(os.path.join(HERE, "config.json"), encoding="utf-8"))
os.environ["ADBUTILS_ADB_PATH"] = CFG["bluestacks_adb"]  # use BlueStacks' adb only (no second adb server)
os.environ["PATH"] = os.path.dirname(CFG["bluestacks_adb"]) + os.pathsep + os.environ.get("PATH", "")

import uiautomator2 as u2   # noqa: E402
import collect as C          # noqa: E402
import sheets_sync           # noqa: E402

DATA = os.path.join(HERE, "data")
LOGS = os.path.join(HERE, "logs")
os.makedirs(DATA, exist_ok=True)
os.makedirs(LOGS, exist_ok=True)
STATE_P = os.path.join(DATA, "state.json")
NO_WINDOW = 0x08000000

log = logging.getLogger("bluering")
log.setLevel(logging.INFO)
_h = logging.handlers.RotatingFileHandler(os.path.join(LOGS, "collector.log"), maxBytes=2_000_000,
                                          backupCount=5, encoding="utf-8")
_h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
log.addHandler(_h)
if sys.stdout and sys.stdout.isatty():
    log.addHandler(logging.StreamHandler(sys.stdout))


def now():
    return dt.datetime.now().astimezone()


def load_state():
    try:
        return json.load(open(STATE_P, encoding="utf-8"))
    except Exception:
        return {}


def save_state(st):
    tmp = STATE_P + ".tmp"
    json.dump(st, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    os.replace(tmp, STATE_P)


def record_error(st, where, err):
    msg = f"{where}: {err}"
    log.error(msg)
    errs = st.setdefault("recent_errors", [])
    errs.append({"at": now().isoformat(timespec="seconds"), "msg": msg[:400]})
    st["recent_errors"] = errs[-30:]
    C.append_jsonl("errors.jsonl", {"at": now().isoformat(timespec="seconds"), "where": where, "error": str(err)})


# ------------------------------------------------------------------ emulator
def adb(*args, timeout=30):
    r = subprocess.run([CFG["bluestacks_adb"], *args], capture_output=True, text=True, timeout=timeout,
                       creationflags=NO_WINDOW)
    return (r.stdout or "") + (r.stderr or "")


def player_running():
    out = subprocess.run(["tasklist", "/FI", "IMAGENAME eq HD-Player.exe", "/NH"], capture_output=True,
                         text=True, creationflags=NO_WINDOW).stdout
    return "HD-Player.exe" in out


def launch_player():
    log.info("launching BlueStacks + BlueRing")
    subprocess.Popen([CFG["bluestacks_player"], "--instance", CFG["bluestacks_instance"],
                      "--cmd", "launchApp", "--package", C.PKG], creationflags=NO_WINDOW, close_fds=True)


def device_ready():
    serial = CFG["adb_serial"]
    if serial not in adb("devices"):
        adb("connect", serial)
    if f"{serial}\tdevice" not in adb("devices"):
        return False
    return adb("-s", serial, "shell", "getprop", "sys.boot_completed").strip().endswith("1")


def ensure_emulator(st, wait_s=240):
    if device_ready():
        return
    if not player_running():
        launch_player()
        st["bluestacks_launches"] = st.get("bluestacks_launches", 0) + 1
    t0 = time.time()
    while time.time() - t0 < wait_s:
        time.sleep(10)
        if device_ready():
            log.info("emulator ready after %.0fs", time.time() - t0)
            time.sleep(15)  # let the launcher / app settle
            return
    raise RuntimeError("emulator/adb not ready")


def restart_player(st):
    log.warning("restarting BlueStacks")
    subprocess.run(["taskkill", "/IM", "HD-Player.exe", "/F"], capture_output=True, creationflags=NO_WINDOW)
    time.sleep(10)
    ensure_emulator(st)


def connect():
    d = u2.connect(CFG["adb_serial"])
    d.info  # noqa - forces the uiautomator service up
    return d


# ------------------------------------------------------------------ jobs
def with_recovery(st, what, fn, attempts=4):
    """run fn(d) with escalating recovery: retry -> start app -> force-restart app -> restart BlueStacks."""
    last = None
    for i in range(attempts):
        try:
            ensure_emulator(st)
            d = connect()
            if i == 1:
                d.app_start(C.PKG); time.sleep(8)
            elif i == 2:
                d.app_stop(C.PKG); time.sleep(2); d.app_start(C.PKG); time.sleep(12)
            elif i == 3:
                restart_player(st); d = connect(); d.app_start(C.PKG); time.sleep(12)
            return fn(d)
        except Exception as e:
            last = e
            log.warning("%s attempt %d failed: %s", what, i + 1, e)
            time.sleep(5)
    raise RuntimeError(f"{what} failed after {attempts} attempts: {last}")


def interval_job(st):
    def run(d):
        rec = C.read_interval(d)
        if rec["live"]["solar_w"] is None or rec["today_card"]["produced_kwh"] is None:
            raise RuntimeError("site page read incomplete")
        return rec
    rec = with_recovery(st, "interval", run)
    prev = C.last_jsonl("interval.jsonl",
                        lambda r: r.get("today_card") and r.get("energy", {}).get("delta_flag") != "stale")
    rec = C.add_deltas(rec, prev)
    C.append_jsonl("interval.jsonl", rec)
    st["last_interval_ok"] = rec["read_at"]
    st["last_interval"] = {"solar_w": rec["live"]["solar_w"], "home_w": rec["live"]["home_w"],
                           "grid_w": rec["live"]["grid_w"], "grid_dir": rec["live"]["grid_dir"],
                           **rec["today_card"], **rec["energy"]}
    log.info("interval ok %s", json.dumps(st["last_interval"], ensure_ascii=False))


def missing_days():
    have = {d for d, r in sheets_sync.best_daily().items() if r.get("quality") == "ok"
            and r.get("array_quality") == "ok"}
    today = now().date()
    days = [((today - dt.timedelta(days=k)).isoformat(), k) for k in range(1, CFG["backfill_days"] + 1)]
    return [(d, k) for d, k in days if d not in have]


def daily_job(st, max_days=3):
    if now().hour < CFG["daily_after_hour"]:
        return
    tries = st.setdefault("daily_tries", {})
    for date, offset in missing_days()[:max_days]:
        if tries.get(date, 0) >= 6:   # give up on a day after 6 tries; stays in STATUS as a problem
            continue
        tries[date] = tries.get(date, 0) + 1
        def run(d):
            r = C.read_daily(d, offset)
            if r.get("date") != date:
                raise RuntimeError(f"expected {date}, chart showed {r.get('date')}; errors={r.get('errors')}")
            return r
        try:
            rec = with_recovery(st, f"daily {date}", run, attempts=2)
            C.append_jsonl("daily.jsonl", rec)
            log.info("daily %s solar=%s home=%s grid=%s saved=%s q=%s array=%s aq=%s err=%s", date,
                     rec.get("solar_kwh"), rec.get("home_kwh"), rec.get("net_grid_kwh"), rec.get("saved_thb"),
                     rec.get("quality"), rec.get("array_total_kwh"), rec.get("array_quality"), rec.get("errors"))
            if rec.get("quality") == "ok" and rec.get("array_quality") == "ok":
                st["last_daily_ok"] = {"date": date, "read_at": rec["read_at"]}
        except Exception as e:
            record_error(st, f"daily {date}", e)


def sync_job(st):
    try:
        res = sheets_sync.sync()
        st["sync"] = {"at": now().isoformat(timespec="seconds"), **res}
        if res.get("status") == "ok":
            log.info("sync %s", res)
    except Exception as e:
        st["sync"] = {"at": now().isoformat(timespec="seconds"), "status": f"error: {e}"[:300]}
        record_error(st, "sync", e)


# ------------------------------------------------------------------ status + publishing
def write_status(st):
    li = st.get("last_interval", {})
    dl = st.get("last_daily_ok", {})
    errs = st.get("recent_errors", [])
    cutoff = (now() - dt.timedelta(hours=24)).isoformat()
    errs24 = [e for e in errs if e["at"] >= cutoff]
    md = sheets_sync.best_daily()
    probs = []
    if st.get("sync", {}).get("status") == "no-credentials":
        probs.append("Google credentials missing on the Dell (secrets/) -> data is kept locally in data/*.jsonl "
                     "and will be synced to Dell_Interval / Dell_Daily automatically once credentials exist.")
    if not st.get("git_publish_ok"):
        probs.append("GitHub push from the Dell not configured (gh not logged in) -> STATUS.md on GitHub is "
                     "updated only when someone pushes it.")
    for date, n in sorted(st.get("daily_tries", {}).items()):
        if n >= 6 and date not in md:
            probs.append(f"daily {date}: gave up after {n} tries")
    for date, r in sorted(md.items())[-7:]:
        s, a = r.get("solar_kwh"), r.get("array_total_kwh")
        if s is not None and a is not None and abs(s - a) > CFG["compare_threshold_kwh"]:
            probs.append(f"{date}: app array {a} kWh vs solar {s} kWh (diff {round(s - a, 2)})")
    last_ok = st.get("last_interval_ok", "-")
    stale = last_ok == "-" or (now() - dt.datetime.fromisoformat(last_ok)).total_seconds() > 45 * 60
    lines = [
        "# BlueRing collector - STATUS",
        "",
        f"_updated {now().isoformat(timespec='seconds')} by daemon.py on the Dell (pid {os.getpid()}, "
        f"running since {st.get('started_at', '-')})_",
        "",
        "## State",
        f"- overall: **{'STALE - no successful reading for >45 min' if stale else 'RUNNING'}**",
        f"- last successful 15-min reading: {last_ok}",
        f"  - Solar {li.get('solar_w')} W, Home {li.get('home_w')} W, Grid {li.get('grid_w')} W ({li.get('grid_dir')}),"
        f" today Produced {li.get('produced_kwh')} kWh / Consumed {li.get('consumed_kwh')} kWh /"
        f" Self-powered {li.get('self_powered_pct')}%, interval dP {li.get('d_produced_kwh')} dC"
        f" {li.get('d_consumed_kwh')} kWh ({li.get('delta_flag')})",
        f"- last closed day collected: {dl.get('date', '-')} (read {dl.get('read_at', '-')})",
        f"- Sheet sync: {json.dumps(st.get('sync', {}), ensure_ascii=False)}",
        f"- BlueStacks launched by daemon: {st.get('bluestacks_launches', 0)} times",
        "",
        "## Links",
        "- repo: https://github.com/ppeeradet/Solar/tree/main/bluering-collector",
        "- web app: https://ppeeradet.github.io/Solar/ (v17, Apps Script Version 4, deployed 2026-12-16)",
        "",
        "## What is running",
        "- Task Scheduler task `BlueRing Collector` -> `.venv\\Scripts\\pythonw.exe daemon.py`"
        " (at logon + every 15 min watchdog; single instance)",
        "- readings every 15 min; closed daily totals + 8 panels after 06:00",
        "",
        "## Open problems",
        *([f"- {p}" for p in probs] or ["- none"]),
        "",
        f"## Errors in last 24 h ({len(errs24)})",
        *([f"- {e['at']} {e['msg']}" for e in errs24[-10:]] or ["- none"]),
        "",
    ]
    tmp = os.path.join(HERE, "STATUS.md.tmp")
    open(tmp, "w", encoding="utf-8", newline="\n").write("\n".join(lines))
    os.replace(tmp, os.path.join(HERE, "STATUS.md"))


def publish(st):
    """push STATUS.md / NOTES.md to Drive (existing files, by id) and GitHub, at most hourly."""
    last = st.get("last_publish")
    if last and (now() - dt.datetime.fromisoformat(last)).total_seconds() < 3600:
        return
    st["last_publish"] = now().isoformat(timespec="seconds")
    for name, fid in CFG.get("drive_files", {}).items():
        try:
            if sheets_sync.update_drive_file(fid, os.path.join(HERE, name)):
                log.info("drive updated %s", name)
        except Exception as e:
            record_error(st, f"drive {name}", e)
    if os.path.isdir(os.path.join(HERE, ".git")):
        try:
            g = lambda *a: subprocess.run(["git", *a], cwd=HERE, capture_output=True, text=True, timeout=120,
                                          creationflags=NO_WINDOW)
            g("add", "STATUS.md", "NOTES.md")
            g("commit", "-m", f"status {now().strftime('%Y-%m-%d %H:%M')}")
            r = g("push")
            st["git_publish_ok"] = r.returncode == 0
            if r.returncode != 0:
                log.info("git push not possible: %s", (r.stderr or "").strip()[:200])
        except Exception as e:
            st["git_publish_ok"] = False
            log.info("git push failed: %s", e)


# ------------------------------------------------------------------ main loop
def tick(st):
    try:
        interval_job(st)
    except Exception as e:
        record_error(st, "interval", e)
    try:
        daily_job(st)
    except Exception as e:
        record_error(st, "daily", e)
    sync_job(st)
    try:
        write_status(st)
        publish(st)
    except Exception as e:
        record_error(st, "status", e)
    save_state(st)


def next_slot(t):
    step = CFG["interval_minutes"]
    m = (t.minute // step + 1) * step
    return t.replace(minute=0, second=20, microsecond=0) + dt.timedelta(minutes=m)


def main():
    lockf = open(os.path.join(DATA, "daemon.lock"), "a+")
    try:
        msvcrt.locking(lockf.fileno(), msvcrt.LK_NBLCK, 1)
    except OSError:
        return  # already running
    st = load_state()
    st["started_at"] = now().isoformat(timespec="seconds")
    st["pid"] = os.getpid()
    log.info("daemon start pid=%s", os.getpid())
    once = "--once" in sys.argv
    tick(st)
    while not once:
        t = next_slot(now())
        while now() < t:
            time.sleep(min(30, max(1, (t - now()).total_seconds())))
        tick(st)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        log.critical("daemon crashed:\n%s", traceback.format_exc())
        raise

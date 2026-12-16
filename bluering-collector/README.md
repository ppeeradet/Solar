# bluering-collector

Reads solar data from the **BlueRing** app (site `Home135`) running in **BlueStacks** on the Dell PC,
using `uiautomator2` (UI text, no OCR), and writes it to the collector's own tabs in the Google Sheet
`BlueRing_Solar_Daily_Data`.

> Never writes to MacroDroid's tabs (`Daily_Data`, `Panel_Mapping`, `Daily_Analytics`, ...). MacroDroid is the
> daily backup. `sheets_sync._own()` refuses any tab not starting with `Dell_`.

## What it collects

| Tab | When | Columns |
|---|---|---|
| `Dell_Interval` | every 15 min, 24 h | live Solar / Home / Grid (W), grid direction (buy/sell, derived from the power balance), today's cumulative Produced / Consumed (kWh), Self-powered %, **energy in the interval** (`d_produced_kwh`, `d_consumed_kwh`, midnight reset handled, `delta_flag`) |
| `Dell_Daily` | once a day after 06:00 (+ catch-up of the last 7 days) | closed totals of the previous day: Solar produced, Home usage, Net grid, Savings (THB), balance check, Array total + 8 panels (Wh), comparison with MacroDroid's `array_total_kwh` (flag if diff > 0.2 kWh) |

## Files

| File | Purpose |
|---|---|
| `daemon.py` | long-running collector (plain Python). Launches / relaunches BlueStacks + BlueRing, retries with escalating recovery, logs to `logs/collector.log`, writes `STATUS.md` |
| `collect.py` | screen reader library + CLI (`--no-touch`, `--interval`, `--day-offset N --shots`) |
| `sheets_sync.py` | upload to `Dell_Interval` / `Dell_Daily` (needs Google credentials in `secrets/`) |
| `config.json` | ids, paths, schedule, panel order (no secrets) |
| `install_task.ps1` | registers the Task Scheduler task + disables sleep |
| `explore.py`, `probe_*.py` | exploration scripts used while building (kept for reference) |
| `NOTES.md` | full engineering log (Thai) |
| `STATUS.md` | current state, rewritten by the daemon every 15 min |

## Config

Copy `config.example.json` to `config.json` and fill in the ids and inverter serials. `config.json`, `NOTES.md`, `STATUS.md`,
`secrets/`, `data/`, `logs/` and screenshots / UI dumps stay on the PC (public repo).

## Setup (Windows, BlueStacks polar, instance `Baklava64`, adb `127.0.0.1:6610`)

```powershell
cd C:\Users\Dell\bluering-collector
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
powershell -ExecutionPolicy Bypass -File install_task.ps1     # task "BlueRing Collector" + no sleep
```
BlueRing must be logged in once by hand. Windows is **not** set to auto-login: after a reboot someone has to
log in, then the task starts BlueStacks, BlueRing and the collector by itself.

### Google credentials (needed for the automatic Sheet sync)

Until they exist, readings are kept in `data/*.jsonl` and synced later (nothing is lost).
Option A, service account:
1. Google Cloud console -> create a project -> enable *Google Sheets API* and *Google Drive API*.
2. IAM -> Service accounts -> create -> Keys -> Add key (JSON) -> save as `secrets\service_account.json`.
3. Share the spreadsheet **and** the Drive folder with the service account e-mail as *Editor*.

Option B, your own account: put an authorized-user token (google-auth JSON with refresh_token, scopes
spreadsheets + drive) at `secrets\token.json`.

### GitHub publishing of STATUS.md (optional)
`gh auth login` on the Dell -> the daemon then commits and pushes `STATUS.md` / `NOTES.md` hourly.

## Manual commands
```powershell
$env:PATH = "C:\Program Files\BlueStacks_polar;$env:PATH"
.\.venv\Scripts\python.exe collect.py --no-touch                 # read current screen, no taps
.\.venv\Scripts\python.exe collect.py --day-offset 1 --shots     # yesterday + panels, with screenshots
.\.venv\Scripts\python.exe sheets_sync.py                         # push backlog to the Sheet
Get-Content logs\collector.log -Tail 30
```

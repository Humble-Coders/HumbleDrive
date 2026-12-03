# ESP32 GPS tracker

A small device that reports a truck's live position to Humble Drive. An ESP32
reads a u-blox NEO-6M GPS, stores every fix on flash first, and posts batches to
the `device-track` edge function over verified HTTPS. The supervisor sees it on
the web dashboard's **Live tracker** page (PRD D-44).

It is just another client: it talks only to an edge function, holds only the
public project URL and **its own revocable device token**, and never any
Supabase secret key, database credential, or Google/Resend key.

## Hardware

| Part | Notes |
|---|---|
| ESP32 DevKit (ESP-WROOM-32, CP2102 USB) | Runs MicroPython 1.29 |
| GY-NEO6MV2 (u-blox NEO-6M) | 9600 baud NMEA, coin cell for warm starts |
| GPS antenna (patch or external) | Needs a view of the sky; a window sill works |

### Wiring

| GPS | ESP32 |
|---|---|
| VCC | 3V3 (regulated) — VIN also works but dips with USB/Wi-Fi load |
| GND | GND |
| TX | RX2 (GPIO16) |
| RX | TX2 (GPIO17) |

TX and RX cross over. If the GPS keeps going silent (LED "mostly on", see
below), the cause has always been power: use a good 5 V 2 A supply or power bank
with a short cable, add a 220–1000 µF capacitor across the GPS board's VCC/GND,
and check that an external antenna or SMA adapter is not shorting the feed.

## Firmware layout (`firmware/`)

| File | Role |
|---|---|
| `main.py` | Entry point; restarts the board if the app ever crashes |
| `app.py` | Tasks: GPS read, 5 s sampling, upload, LED, button, status log |
| `gps.py` | NMEA parser → fixes in the backend's format (RMC `A` only) |
| `store.py` | Offline queue on flash (JSON-lines segments, deleted only on 2xx) |
| `uplink.py` | Non-blocking HTTPS with a pinned CA bundle and hostname check |
| `wifimgr.py` | Saved networks + setup hotspot with a captive portal |
| `config.py` | Non-secret settings (project URL, intervals, pins) |
| `ca.pem` | Pinned roots for `*.supabase.co`: GTS Root R1/R4, ISRG Root X1/X2 |

### Files that exist only on the board (never committed)

| File | What |
|---|---|
| `device_token.txt` | This device's bearer token. The server stores only its SHA-256 |
| `wifi.json` | Saved Wi-Fi networks (written by the setup portal) |
| `ap_password.txt` | Setup hotspot password; generated randomly on first boot if missing — don't copy one board's file to another |
| `dev_endpoint.txt` | Optional: URL of a local mock server for testing |
| `gps_debug.txt` | Optional: if present, prints one `GPS {json}` line per second for `tools/gps_live.py` |

## Backend contract

`POST https://<project>.supabase.co/functions/v1/device-track`,
`Authorization: Bearer <device token>`, body
`{"fixes":[{lat,lng,speed_mps,heading_deg,accuracy_m:null,hdop,satellites,recorded_at}]}`.

- `recorded_at` is GPS (RMC) UTC time, never the board clock.
- 200 → batch deleted from flash. 400 → batch moved to `q/rejected.jsonl` (capped).
  401/403 → uploads stop, LED solid. Network errors, 404 and 5xx → kept and
  retried with backoff (max 120 s).
- With no fix, an empty `{"fixes":[]}` check-in every 30 s marks the device as
  seen ("Connected, waiting for GPS" on the dashboard).
- One fix every 5 s, sent every 5 s.

TLS needs a correct clock: GPS time on the first fix, else NTP, else the `Date`
header of a plain HTTP request to the project host (some networks block NTP).
GPS replaces the other sources as soon as it has a fix.

## Status LED (blue, GPIO2)

Most serious problem wins:

| Pattern | Meaning |
|---|---|
| Dark, one short flash per batch (~5 s) | All good — positions accepted by the server |
| Fast blink | Connected; GPS searching for satellites |
| 3 blinks + pause | Wi-Fi OK, server not accepting (retrying) |
| Mostly on, short blips | GPS module silent — power or wiring |
| 2 blinks + pause | Setup hotspot open — join it from a phone |
| Slow blink (1 s) | Looking for Wi-Fi |
| Solid on | Device token rejected — uploads stopped |

## Wi-Fi setup

With no saved network in range the board opens a hotspot named
`HumbleDrive-Tracker-XXXX` (password in `ap_password.txt` on the board). Join it
from a phone; the setup page opens (or visit `http://192.168.4.1`), pick a
**2.4 GHz** network and enter its password. Up to 10 networks are remembered and
the strongest in range is used. Hold **BOOT** for 2 s to reopen the hotspot at
any time.

## Build and flash

```powershell
pip install mpremote "mpy-cross==1.29.0.post2"
powershell -ExecutionPolicy Bypass -File .\build.ps1 -Port COM13
```

First-time board setup: flash MicroPython 1.29 for `ESP32_GENERIC` with esptool,
then copy `device_token.txt` to the board on its own
(`python -m mpremote connect COM13 fs cp device_token.txt :device_token.txt`).

### Memory

ESP32 boards without PSRAM share RAM between the Python heap and mbedTLS, and
the Python heap grows into free RAM on demand. If it grows too far, the TLS
handshake fails with `ENOMEM`. The firmware avoids that by:

- precompiling modules to `.mpy` (no compile-time spike at import),
- parsing the CA bundle once into one shared `SSLContext`,
- sending request bodies as small parts instead of one big string,
- reading at most 1 KB of each reply, and setting `gc.threshold(8 KB)`.

## Tools (`tools/`)

| Tool | Use |
|---|---|
| `gps_live.py` | Live GPS signal page at `http://localhost:8090` (needs `gps_debug.txt` on the board) |
| `serial_log.py` | Reset the board and log its output with timestamps |
| `mock_server.py` | Local stand-in for `device-track`; switch replies via `mock_mode.txt` (`ok`, `500`, `400`, `401`) |
| `tls_test.py` | On-device check: pinned CA → HTTP 401 from `admin-me`, look-alike CA refused |
| `ubx_check.py` | Ask the NEO-6M for its version and antenna/RF status |
| `uart_raw.py` | Show raw bytes from the GPS at common baud rates |

Run on-device tools with `python -m mpremote connect COM13 run tools/<tool>.py`.

# Runs on the ESP32: proves Wi-Fi + DNS + TLS + certificate pinning to Supabase
# without any secret. Expected: real CA -> HTTP 401, fake CA -> refused.
import time
import asyncio
import network
import config
import uplink
import wifimgr

sta = network.WLAN(network.WLAN.IF_STA)
sta.active(True)
if not sta.isconnected():
    for n in wifimgr.load():
        sta.connect(n["ssid"], n["password"])
        for _ in range(30):
            if sta.isconnected():
                break
            time.sleep(0.5)
        if sta.isconnected():
            break
print("wifi connected:", sta.isconnected())

try:
    import ntptime
    ntptime.settime()
    print("clock:", time.gmtime()[:6])
except Exception as e:
    print("ntp failed:", e)
    import machine
    t = asyncio.run(uplink.http_date(config.SUPABASE_URL.split("://")[1]))
    machine.RTC().datetime((t[0], t[1], t[2], 0, t[3], t[4], t[5], 0))
    print("clock from HTTP Date:", time.gmtime()[:6])

url = config.SUPABASE_URL + "/functions/v1/admin-me"


async def attempt(label, cafile):
    with open(cafile, "rb") as f:
        ca = f.read()
    t = time.ticks_ms()
    try:
        status, body = await uplink.request("GET", url, cadata=ca)
        print(label, "-> HTTP", status, body[:120], "(%d ms)" % time.ticks_diff(time.ticks_ms(), t))
    except Exception as e:
        print(label, "-> REFUSED:", type(e).__name__, e, "(%d ms)" % time.ticks_diff(time.ticks_ms(), t))


asyncio.run(attempt("pinned 4-root bundle", "ca.pem"))
asyncio.run(attempt("fake CA          ", "fake_ca.der"))

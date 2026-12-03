# Ask the u-blox NEO-6M about itself: version (MON-VER) and RF/antenna
# hardware status (MON-HW: antenna status/power, noise, AGC, jamming).
import time
import struct
from machine import UART

uart = UART(2, baudrate=9600, rx=16, tx=17, rxbuf=4096, timeout=0)


def frame(cls, mid, payload=b""):
    body = bytes([cls, mid]) + struct.pack("<H", len(payload)) + payload
    a = b = 0
    for x in body:
        a = (a + x) & 0xFF
        b = (b + a) & 0xFF
    return b"\xb5\x62" + body + bytes([a, b])


def poll(cls, mid, wait_ms=1500):
    uart.read()  # drop pending NMEA
    uart.write(frame(cls, mid))
    buf = b""
    end = time.ticks_add(time.ticks_ms(), wait_ms)
    while time.ticks_diff(end, time.ticks_ms()) > 0:
        d = uart.read()
        if d:
            buf += d
            i = buf.find(b"\xb5\x62" + bytes([cls, mid]))
            if i >= 0 and len(buf) >= i + 6:
                n = struct.unpack("<H", buf[i + 4:i + 6])[0]
                if len(buf) >= i + 8 + n:
                    return buf[i + 6:i + 6 + n]
        time.sleep_ms(20)
    return None


# 1. Is NMEA flowing, and which sentences?
counts = {}
buf = b""
end = time.ticks_add(time.ticks_ms(), 3000)
while time.ticks_diff(end, time.ticks_ms()) > 0:
    d = uart.read()
    if d:
        buf += d
        while b"\n" in buf:
            line, buf = buf.split(b"\n", 1)
            if line.startswith(b"$") and len(line) > 6:
                k = line[1:6].decode("ascii", "replace")
                counts[k] = counts.get(k, 0) + 1
    time.sleep_ms(20)
print("NMEA in 3 s:", counts)

# 2. Version
v = poll(0x0A, 0x04)
if v:
    sw = v[0:30].split(b"\0")[0].decode()
    hw = v[30:40].split(b"\0")[0].decode()
    ext = [v[i:i + 30].split(b"\0")[0].decode() for i in range(40, len(v), 30)]
    print("MON-VER: software=%s hardware=%s extra=%s" % (sw, hw, ext))
else:
    print("MON-VER: no answer (module may be a clone or UBX input disabled)")

# 3. Hardware / antenna status, a few samples
AST = {0: "INIT", 1: "DONTKNOW (board has no antenna supervisor)", 2: "OK", 3: "SHORT", 4: "OPEN (no antenna detected)"}
APW = {0: "OFF", 1: "ON", 2: "DONTKNOW"}
for i in range(5):
    p = poll(0x0A, 0x09)
    if not p or len(p) < 54:
        print("MON-HW: no answer")
        break
    noise, agc = struct.unpack("<HH", p[16:20])
    ast, apw = p[20], p[21]
    jam = p[53] if len(p) > 53 else None
    print("MON-HW #%d: antenna=%s power=%s noise=%d agc=%d (%.0f%% gain) jamming=%s" % (
        i + 1, AST.get(ast, ast), APW.get(apw, apw), noise, agc, agc / 8191 * 100, jam))
    time.sleep(1)

# 4. Antenna configuration
c = poll(0x06, 0x13)
if c and len(c) >= 4:
    flags, pins = struct.unpack("<HH", c[:4])
    print("CFG-ANT: flags=0x%04x (svcs=%d scd=%d ocd=%d pdwnOnSCD=%d recovery=%d) pins=0x%04x" % (
        flags, flags & 1, flags >> 1 & 1, flags >> 2 & 1, flags >> 3 & 1, flags >> 4 & 1, pins))

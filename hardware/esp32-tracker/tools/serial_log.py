"""Reset the ESP32 and log everything it prints, with PC timestamps."""
import sys
import time
from datetime import datetime

import serial

port = sys.argv[1] if len(sys.argv) > 1 else "COM13"
s = serial.Serial()
s.port, s.baudrate, s.timeout = port, 115200, 0.5
s.dtr = False
s.rts = False
s.open()
s.rts = True   # pulse EN to restart the board
time.sleep(0.1)
s.rts = False
buf = b""
while True:
    buf += s.read(512)
    while b"\n" in buf:
        line, buf = buf.split(b"\n", 1)
        text = line.decode("utf-8", "replace").rstrip()
        if text:
            print(datetime.now().strftime("%H:%M:%S"), text, flush=True)

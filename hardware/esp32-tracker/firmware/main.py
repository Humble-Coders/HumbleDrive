import sys
import time
import machine
import asyncio

try:
    from app import App
    asyncio.run(App().run())
except KeyboardInterrupt:
    print("tracker: stopped")
except Exception as e:
    sys.print_exception(e)
    print("tracker: crashed, restarting in 10 s")
    time.sleep(10)
    machine.reset()

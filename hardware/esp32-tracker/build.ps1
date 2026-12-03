# Build the tracker firmware and copy it to the ESP32.
#
#   .\build.ps1                 # build + upload to COM13
#   .\build.ps1 -Port COM5      # another port
#   .\build.ps1 -BuildOnly      # just produce build\*.mpy
#
# Needs: pip install mpremote "mpy-cross==1.29.0.post2"  (must match the board's MicroPython 1.29)
#
# Modules are precompiled to .mpy on purpose. Importing .py source makes the
# board compile in RAM, which grows the Python heap into the memory TLS needs,
# and HTTPS then fails with ENOMEM. See README.md, "Memory".
param(
    [string]$Port = "COM13",
    [switch]$BuildOnly
)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$modules = "gps", "store", "uplink", "wifimgr", "app"
New-Item -ItemType Directory -Force build | Out-Null
foreach ($m in $modules) {
    python -m mpy_cross -o "build\$m.mpy" "firmware\$m.py"
    if ($LASTEXITCODE -ne 0) { throw "mpy-cross failed on $m.py" }
}
Write-Host "Built: $($modules -join ', ')"
if ($BuildOnly) { return }

$cmd = @("connect", $Port)
foreach ($m in $modules) { $cmd += @("fs", "cp", "build\$m.mpy", ":$m.mpy", "+") }
# Remove any .py copies of the same modules: MicroPython would import .py first.
$cmd += @("exec", "import os`nfor m in ('gps','store','uplink','wifimgr','app'):`n try: os.remove(m+'.py')`n except OSError: pass", "+")
$cmd += @("fs", "cp", "firmware\config.py", ":config.py", "+",
          "fs", "cp", "firmware\main.py", ":main.py", "+",
          "fs", "cp", "firmware\ca.pem", ":ca.pem", "+",
          "reset")
python -m mpremote @cmd
if ($LASTEXITCODE -ne 0) {
    # The first connect often catches the board mid-reset; one retry is enough.
    python -m mpremote @cmd
}

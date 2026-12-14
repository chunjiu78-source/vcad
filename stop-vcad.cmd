@echo off
chcp 65001 >nul
setlocal
taskkill /IM vcad-tray.exe /F >nul 2>&1
set "PIDFILE=d:\Desktop\ai_dev\vcad\.vcad-dev.pid"
if exist "%PIDFILE%" (
    set /p VPID=<"%PIDFILE%"
    if not "%VPID%"=="" (
        taskkill /T /F /PID %VPID% >nul 2>&1
    )
    del /q "%PIDFILE%" >nul 2>&1
)
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -like '*d:\Desktop\ai_dev\vcad*vite*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
echo vcad 托盘及后台服务已停止。
timeout /t 2 >nul

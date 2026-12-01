@echo off
chcp 936 >nul
setlocal
cd /d "%~dp0运行版"

set "PORT=8897"
set "PY="

echo.
echo  ============================================
echo   绿茵人生 · 生涯模拟器
echo   平台版本 0.1.15
echo  ============================================
echo.

where py >nul 2>nul && (set "PY=py -3" & goto run)
where python >nul 2>nul && (set "PY=python" & goto run)
if exist "%USERPROFILE%\AppData\Local\anaconda3\python.exe" (
    set "PY=%USERPROFILE%\AppData\Local\anaconda3\python.exe"
    goto run
)

echo  [错误] 没有找到 Python。
echo  请安装 Python 3，或把本文件里的 PY 改成你的 python.exe 路径。
echo.
pause
exit /b 1

:run
echo   正在启动本地服务 http://127.0.0.1:%PORT%
echo   浏览器打开后即可游玩；关闭本窗口即停止服务。
echo   若端口被占用，改上面的 PORT 后重新双击。
echo.
start "" "http://127.0.0.1:%PORT%/"
%PY% -m http.server %PORT% --bind 127.0.0.1

echo.
echo  服务已停止。
pause

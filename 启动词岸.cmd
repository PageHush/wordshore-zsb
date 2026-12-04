@echo off
setlocal
cd /d "%~dp0"
title 词岸 - 本地学习工作台

where py >nul 2>nul
if %errorlevel%==0 (
  py -3 server.py --open
  goto :end
)

where python >nul 2>nul
if %errorlevel%==0 (
  python server.py --open
  goto :end
)

echo.
echo 没有找到 Python。你可以直接双击 index.html 打开工作台，
echo 或安装 Python 3 后重试。通过本地服务器打开可以启用离线缓存。
echo.
pause

:end
endlocal

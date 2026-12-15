@echo off
setlocal
chcp 65001 >nul
if not exist "%ProgramFiles%\nodejs\node.exe" (
  echo 请先安装 Node.js 22.13 或更高版本。
  pause
  exit /b 1
)
echo 仅用于站长的 Windows 常开电脑。请先更新网站，等待正在进行的转存结束。
echo 将保留配对，备份旧版工具并启动新版家庭主机。此操作不会开启网站的访客权限。
"%SystemRoot%\System32\choice.exe" /c YN /n /m "确认更新？[Y/N] "
if errorlevel 2 exit /b 0
if not errorlevel 1 exit /b 0
"%ProgramFiles%\nodejs\node.exe" "%~dp0update-home-runner.mjs" --apply
pause

@echo off
chcp 65001 >nul 2>nul
setlocal
set "PYTHONIOENCODING=utf-8"
set "PYTHONUTF8=1"
set "HERE=%~dp0"

where py >nul 2>nul && (
  py -3 -c "import sys" >nul 2>nul && (
    py -3 "%HERE%run.py" gui %*
    goto :done
  )
)
where python >nul 2>nul && (
  python -c "import sys" >nul 2>nul && (
    python "%HERE%run.py" gui %*
    goto :done
  )
)
set "BUNDLED=%USERPROFILE%\.dsh\dsh-runtimes\dsh-next-primary-runtime\dependencies\python\python.exe"
if exist "%BUNDLED%" (
  "%BUNDLED%" "%HERE%run.py" gui %*
  goto :done
)
echo.
echo [ERROR] 未找到 Python 3.10+。请安装 Python 后重试，
echo         或执行:  python run.py gui
echo.
:done
echo.
echo 工作室已关闭，按任意键退出。
pause >nul

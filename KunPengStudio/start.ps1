#requires -Version 5.1
<#
  KunPeng Powertrain Studio launcher.
  Right-click -> "Run with PowerShell", or:
    powershell -ExecutionPolicy Bypass -File .\start.ps1
#>

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$env:PYTHONUTF8 = '1'
$env:PYTHONIOENCODING = 'utf-8'

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $here

$candidates = @()
if (Get-Command py -ErrorAction SilentlyContinue) { $candidates += , @('py', '-3') }
if (Get-Command python -ErrorAction SilentlyContinue) { $candidates += , @('python') }
$bundled = Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-next-primary-runtime\dependencies\python\python.exe'
if (Test-Path $bundled) { $candidates += , @($bundled) }

$python = $null
$prefix = @()
foreach ($cand in $candidates) {
    $exe = $cand[0]
    $pre = @($cand | Select-Object -Skip 1)
    try {
        & $exe @pre -c "import sys" *> $null
        if ($LASTEXITCODE -eq 0) {
            $python = $exe
            $prefix = $pre
            break
        }
    } catch { }
}

if (-not $python) {
    Write-Host ''
    Write-Host '[ERROR] 未找到 Python 3.10+。' -ForegroundColor Red
    Write-Host '请安装 Python 后重试，或执行: python run.py gui'
    Write-Host ''
    Read-Host '按 Enter 退出'
    exit 1
}

Write-Host "KunPeng Powertrain Studio"
Write-Host "Python: $python"
Write-Host ''

$code = 0
try {
    & $python @prefix "$here\run.py" gui @args
    $code = $LASTEXITCODE
} catch {
    Write-Host ('启动失败: ' + $_.Exception.Message) -ForegroundColor Red
    $code = 1
}

Write-Host ''
Write-Host '工作室已关闭。'
Read-Host '按 Enter 退出'
exit $code

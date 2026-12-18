$ErrorActionPreference = 'Stop'
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$launcher = Join-Path $PSScriptRoot 'start-hidden.vbs'
$icon = Join-Path $PSScriptRoot 'public\assets\stupid-chess.ico'
if (!(Test-Path -LiteralPath $launcher)) { throw 'Extract the whole project first.' }
$ws = New-Object -ComObject WScript.Shell
$link = $ws.CreateShortcut((Join-Path $desktop 'Stupid Chess.lnk'))
$link.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
$link.Arguments = '"' + $launcher + '"'
$link.WorkingDirectory = $PSScriptRoot
$link.IconLocation = $icon + ',0'
$link.Description = 'Stupid Chess - blindfolded LLM chess'
$link.Save()
Write-Host 'Updated Stupid Chess desktop shortcut.'

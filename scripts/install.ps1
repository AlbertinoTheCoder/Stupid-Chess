# Windows PowerShell 5.1+ and PowerShell 7. Per-user, side-by-side installation.
[CmdletBinding()]
param([switch]$Launch, [switch]$Rollback, [switch]$NoBrowser)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$root = Join-Path $env:LOCALAPPDATA 'StupidChess'
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$feed = 'https://api.github.com/repos/AlbertinoTheCoder/Stupid-Chess/releases/latest'
$releaseBase = 'https://github.com/AlbertinoTheCoder/Stupid-Chess/releases/download'
$zipName = 'Stupid-Chess-win-x64.zip'
$port = 4747
$url = "http://localhost:$port/"
$stateFile = Join-Path $root 'current.json'
$launcher = Join-Path $root 'launch.ps1'
$versions = Join-Path $root 'versions'
$log = Join-Path $root 'updates.log'
$headers = @{'User-Agent'='StupidChess-Windows';Accept='application/vnd.github+json'}
$utf8 = New-Object Text.UTF8Encoding($false)
if (![Environment]::Is64BitOperatingSystem) { throw 'Stupid Chess requires 64-bit Windows.' }
[IO.Directory]::CreateDirectory($versions) | Out-Null

function Write-UpdateLog($message) {
    Add-Content -LiteralPath $log -Value ("{0:u} {1}" -f [datetime]::UtcNow,$message) -Encoding UTF8
}
function Set-AtomicFile($file, [byte[]]$bytes) {
    $tmp = "$file.$([guid]::NewGuid().ToString('N')).tmp"
    [IO.File]::WriteAllBytes($tmp,$bytes)
    if ([IO.File]::Exists($file)) { [IO.File]::Replace($tmp,$file,"$file.bak") }
    else { [IO.File]::Move($tmp,$file) }
}
function Save-State($state) {
    Set-AtomicFile $stateFile $utf8.GetBytes(($state | ConvertTo-Json -Compress))
}
function Get-AppPath($id) {
    if ($id -notmatch '^v\d+\.\d+\.\d+-[a-f0-9]{12}$') { throw 'Invalid version directory.' }
    Join-Path $versions $id
}
function Read-State {
    foreach ($path in @($stateFile,"$stateFile.bak")) {
        if (!(Test-Path -LiteralPath $path)) { continue }
        try {
            $s = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
            $null = Get-AppPath $s.active
            if ($s.previous) { $null = Get-AppPath $s.previous }
            return $s
        } catch { Write-UpdateLog 'Unreadable version pointer. Checking backup.' }
    }
}
function Get-RunningApp {
    try {
        $ping = Invoke-RestMethod "http://127.0.0.1:$port/api/ping" -TimeoutSec 2 -UseBasicParsing
    } catch { return }
    if ($ping.app -ne 'stupid-chess') { throw "Port $port is already in use." }
    return $ping
}
function Open-Game {
    if (!$NoBrowser) { Start-Process -FilePath $url }
}
function Start-CheckedGame($id) {
    $dir = Get-AppPath $id
    $node = Join-Path $dir 'runtime/node.exe'
    $env:SC_DATA_DIR = Join-Path $root 'data'
    $env:SC_VOICE_DIR = Join-Path $root 'voices'
    $env:SC_BUILD_ID = $id
    $env:PORT = "$port"
    $env:AUTO_EXIT = '1'
    $process = Start-Process -FilePath $node -WorkingDirectory $dir -ArgumentList 'server/server.js' -WindowStyle Hidden -PassThru
    try {
        for ($i=0; $i -lt 65; $i++) {
            Start-Sleep -Milliseconds 150
            if ($process.HasExited) { throw 'Game server exited during startup.' }
            $running = Get-RunningApp
            if ($running -and $running.build -eq $id) { return $process }
        }
        throw 'Game server startup timed out.'
    } catch {
        if (!$process.HasExited) { $process.Kill(); $process.WaitForExit() }
        throw
    }
}
function Install-Shortcut {
    $link = Join-Path $desktop 'Stupid Chess.lnk'
    if ((Test-Path -LiteralPath $link) -and !(Test-Path -LiteralPath "$root/original-shortcut.lnk")) {
        Copy-Item -LiteralPath $link -Destination "$root/original-shortcut.lnk"
    }
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($link)
    $shortcut.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    $shortcut.Arguments = '-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $launcher + '" -Launch'
    $shortcut.WorkingDirectory = $root
    $shortcut.IconLocation = "$root\stupid-chess.ico,0"
    $shortcut.Description = 'Stupid Chess'
    $shortcut.WindowStyle = 7
    $shortcut.Save()
}
function Get-StableRelease {
    $r = Invoke-RestMethod $feed -Headers $headers -UseBasicParsing -TimeoutSec 5
    if ($r.draft -or $r.prerelease -or $r.tag_name -notmatch '^v\d+\.\d+\.\d+$') { throw 'Invalid stable release.' }
    $asset = @($r.assets | Where-Object name -eq $zipName)
    if ($asset.Count -ne 1 -or $asset[0].digest -notmatch '^sha256:[a-f0-9]{64}$') { throw 'Missing release asset or SHA-256 digest.' }
    return @{ tag=$r.tag_name; hash=$asset[0].digest.Substring(7) }
}
function Expand-Release($release) {
    $tag = $release.tag
    $id = "$tag-$($release.hash.Substring(0,12))"
    $target = Get-AppPath $id
    $stage = Join-Path $versions ([guid]::NewGuid().ToString('N'))
    $zip = "$stage.zip"
    try {
        Invoke-WebRequest "$releaseBase/$tag/$zipName" -UseBasicParsing -OutFile $zip -TimeoutSec 180
        $sha=[Security.Cryptography.SHA256]::Create()
        $inputFile=[IO.File]::OpenRead($zip)
        try { $actual=[BitConverter]::ToString($sha.ComputeHash($inputFile)).Replace('-','') }
        finally { $inputFile.Dispose(); $sha.Dispose() }
        if ($actual -ne $release.hash) { throw 'Release SHA-256 mismatch.' }
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory($zip,$stage)
        if ((Get-Content -LiteralPath "$stage/version.txt" -Raw).Trim() -ne $tag.Substring(1)) { throw 'Package version mismatch.' }
        foreach ($file in 'runtime/node.exe','server/server.js','scripts/install.ps1','server/setup.js','public/index.html','public/js/app.js','public/assets/stupid-chess.ico') {
            if (![IO.File]::Exists("$stage/$file")) { throw "Missing $file" }
        }
        $parseErrors=$null
        [void][Management.Automation.Language.Parser]::ParseFile("$stage/scripts/install.ps1",[ref]$null,[ref]$parseErrors)
        if ($parseErrors.Count) { throw 'Invalid launcher script.' }
        $probe=Start-Process -FilePath "$stage/runtime/node.exe" -WorkingDirectory $stage -ArgumentList 'scripts/health.mjs' -PassThru -WindowStyle Hidden
        if (!$probe.WaitForExit(30000)) { $probe.Kill(); throw 'Engine test timed out.' }
        if ($probe.ExitCode -ne 0) { throw 'Engine test failed.' }
        if ([IO.Directory]::Exists($target)) { $id="$tag-$([guid]::NewGuid().ToString('N').Substring(0,12))"; $target=Get-AppPath $id }
        [IO.Directory]::Move($stage,$target)
        return $id
    } finally {
        if ([IO.File]::Exists($zip)) { [IO.File]::Delete($zip) }
        # Only the unique staging directory created under versions may be deleted.
        if ([IO.Directory]::Exists($stage) -and [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($stage)) -eq $versions -and [IO.Path]::GetFileName($stage) -match '^[a-f0-9]{32}$') {
            [IO.Directory]::Delete($stage,$true)
        }
    }
}
function Enable-Release($id,$previous,$hold) {
    $dir = Get-AppPath $id
    $process=Start-CheckedGame $id
    try {
        Set-AtomicFile "$root/stupid-chess.ico" ([IO.File]::ReadAllBytes("$dir/public/assets/stupid-chess.ico"))
        Set-AtomicFile $launcher ([IO.File]::ReadAllBytes("$dir/scripts/install.ps1"))
        if (!$Launch -or !(Test-Path -LiteralPath "$desktop/Stupid Chess.lnk")) { Install-Shortcut }
        Save-State @{active=$id;previous=$previous;hold=$hold}
    } catch {
        if (!$process.HasExited) { $process.Kill(); $process.WaitForExit() }
        throw
    }
    Write-UpdateLog "Activated $id"
}
function Invoke-Distribution {
    $state = Read-State
    if ($Rollback -and !$state.previous) { throw 'No previous build is available.' }
    $release=$null
    if (!$Rollback) {
        try { $release=Get-StableRelease }
        catch {
            if (!$state) { throw }
            Write-UpdateLog "Update check skipped. $($_.Exception.Message)"
        }
    }
    $running = Get-RunningApp
    if ($running) {
        if ($Rollback -or !$state) { throw 'Close existing Stupid Chess tabs and stop the old server first.' }
        if ($running.build -eq $state.active) {
            $dir = Get-AppPath $state.active
            $setup = Join-Path $dir 'server/setup.js'
            if (Test-Path -LiteralPath $setup) {
                $env:SC_DATA_DIR = Join-Path $root 'data'
                try {
                    Start-Process -FilePath (Join-Path $dir 'runtime/node.exe') -WorkingDirectory $env:SystemRoot -WindowStyle Hidden -ArgumentList ('"' + $setup + '"')
                } catch { Write-UpdateLog 'Could not start background dependency check.' }
            }
        }
        if (!$Launch) { Install-Shortcut }
        Open-Game
        return
    }
    if ($Rollback) {
        Enable-Release $state.previous $state.active ($state.active.Split('-')[0])
    } else {
        $updated=$false
        if ($release -and (!$state -or (([version]$release.tag.Substring(1) -gt [version]$state.active.Split('-')[0].Substring(1)) -and (!$Launch -or $state.hold -ne $release.tag)))) {
            try {
                $id=Expand-Release $release
                Enable-Release $id $state.active ''
                $updated=$true
            } catch {
                Write-UpdateLog "Update rejected. $($_.Exception.Message)"
                if (!$state) { throw }
            }
        }
        if (!$updated) {
            if (!$Launch) { Install-Shortcut }
            try { $null=Start-CheckedGame $state.active }
            catch {
                if (!$state.previous) { throw }
                Write-UpdateLog 'Startup failed. Restoring previous release.'
                Enable-Release $state.previous $state.active ($state.active.Split('-')[0])
            }
        }
    }
    Open-Game
}
$lock=$null
try {
    try { $lock=[IO.File]::Open("$root/update.lock",'OpenOrCreate','ReadWrite','None') }
    catch [IO.IOException] { if (!$Launch) { throw 'Another install or update is running.' }; return }
    $savedEnv=@{}
    foreach($key in 'SC_DATA_DIR','SC_VOICE_DIR','SC_BUILD_ID','PORT','AUTO_EXIT') {
        $savedEnv[$key]=[Environment]::GetEnvironmentVariable($key,'Process')
    }
    try { Invoke-Distribution } finally {
        foreach($key in $savedEnv.Keys) { [Environment]::SetEnvironmentVariable($key,$savedEnv[$key],'Process') }
    }
    if (!$Launch) { Write-Host "Stupid Chess is installed in $root" }
} catch {
    Write-UpdateLog $_.Exception.Message
    if (!$Launch) { throw }
    (New-Object -ComObject WScript.Shell).Popup("Stupid Chess could not start. See $log",15,'Stupid Chess',16) | Out-Null
} finally {
    if ($lock) { $lock.Dispose() }
}

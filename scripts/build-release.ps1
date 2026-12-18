[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version,
    [string]$OutputDir = "$PSScriptRoot/../dist",
    [string]$NodeLicense
)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$base=Split-Path -Parent $PSScriptRoot
$dest=[IO.Directory]::CreateDirectory($OutputDir).FullName
$stage=[IO.Directory]::CreateDirectory((Join-Path $dest ([guid]::NewGuid().ToString('N')))).FullName
$archive=Join-Path $dest 'Stupid-Chess-win-x64.zip'
if (Test-Path -LiteralPath $archive) { throw 'Choose a clean output directory.' }
function Copy-PackageFile($src,$rel){
    $file=Join-Path $stage $rel
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
    [IO.File]::Copy($src,$file)
}
if ((node -p "process.platform+'-'+process.arch") -ne 'win32-x64') { throw 'Use an x64 Windows Node installation.' }
if ((Get-Content "$base/package.json" -Raw | ConvertFrom-Json).version -ne $Version) { throw 'Tag and package version must match.' }
# Only version-controlled application files. Never copy a working data directory.
$files=git -C $base ls-files -- public server
if ($LASTEXITCODE) {throw 'Cannot enumerate app files'}
foreach($rel in $files){
    if ($rel -match '^(public/(index\.html|assets/([wb][KQRBNP]\.png|board\.png|stupid-chess\.ico)|js/[\w-]+\.js|css/[\w-]+\.css)|server/((providers/)?[\w-]+\.js|voice\.py))$') {
        Copy-PackageFile "$base/$rel" $rel
    }
}
foreach($rel in 'package.json','package-lock.json','README.md','scripts/install.ps1','scripts/health.mjs','docs/review.png'){
    Copy-PackageFile "$base/$rel" $rel
}
foreach($rel in 'Copying.txt','README.md','package.json','bin/stockfish-18-lite-single.js','bin/stockfish-18-lite-single.wasm'){
    Copy-PackageFile "$base/node_modules/stockfish/$rel" "node_modules/stockfish/$rel"
}
Copy-PackageFile (Get-Command node.exe).Source 'runtime/node.exe'
$nodeVersion=node -p process.version
if ($NodeLicense){Copy-PackageFile $NodeLicense 'runtime/LICENSE'}
else{Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/nodejs/node/$nodeVersion/LICENSE" -OutFile "$stage/runtime/LICENSE"}
if((Get-Item "$stage/runtime/LICENSE").Length -lt 1000){throw 'Node license missing'}
[IO.File]::WriteAllText("$stage/version.txt",$Version)
[IO.File]::WriteAllText("$stage/THIRD-PARTY.txt","Node.js $nodeVersion - runtime/LICENSE - https://github.com/nodejs/node/tree/$nodeVersion`r`nStockfish.js 18.0.8 - GPL v3 - node_modules/stockfish/Copying.txt - https://github.com/nmrugg/stockfish.js`r`n")
Push-Location $stage
try{
    & ./runtime/node.exe scripts/health.mjs
    if($LASTEXITCODE){throw 'Packaged app smoke test failed'}
    foreach($js in Get-ChildItem public/js -Filter *.js){
        & ./runtime/node.exe --check $js.FullName
        if($LASTEXITCODE){throw 'Invalid client JS'}
    }
} finally {Pop-Location}
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($stage,$archive,[IO.Compression.CompressionLevel]::Fastest,$false)
$hash=(Get-FileHash $archive -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText("$archive.sha256","$hash  Stupid-Chess-win-x64.zip`n")
Copy-Item -LiteralPath "$stage/scripts/install.ps1" -Destination "$dest/install.ps1"
Write-Host "Built $archive ($hash)"

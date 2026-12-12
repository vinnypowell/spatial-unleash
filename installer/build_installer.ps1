# Builds the program with PyInstaller and packs it with Inno Setup.
#   .\build_installer.ps1 -Assets <folder with runtime\ and models\> -Tts <folder with piper\ and voices\> -Whisper <folder with bin\ and the model> -Out <output folder>
param([Parameter(Mandatory)]$Assets, [Parameter(Mandatory)]$Tts, [Parameter(Mandatory)]$Whisper, [Parameter(Mandatory)]$Out, $Version = '1.0.0')
$ErrorActionPreference = 'Stop'
$src = Split-Path $PSScriptRoot -Parent
Set-Location $src                                   # PyInstaller refuses to run from the Windows folder
$work = Join-Path $Out 'work'
$stage = Join-Path $Out 'stage'
if (Test-Path $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path "$stage\tts\piper", "$stage\tts\voices", "$stage\whisper" | Out-Null
Copy-Item "$Tts\piper\*" "$stage\tts\piper" -Recurse
foreach ($v in 'en_GB-jenny_dioco-medium', 'en_GB-alba-medium', 'en_GB-northern_english_male-medium') { Copy-Item "$Tts\voices\$v.onnx", "$Tts\voices\$v.onnx.json" "$stage\tts\voices" }
Copy-Item "$Whisper\bin" "$stage\whisper" -Recurse
Copy-Item "$Whisper\ggml-small-q5_1.bin" "$stage\whisper"

$ErrorActionPreference = 'Continue'
python -m PyInstaller --noconfirm --clean --windowed --name "Spatial UNLEASH" --icon "$src\branding\spatial-unleash.ico" `
  --distpath "$work\dist" --workpath "$work\build" --specpath "$work" --paths "$src\engine" `
  --add-data "$src\ui;ui" --add-data "$Assets\runtime;runtime" --add-data "$Assets\models;models" --add-data "$stage\tts;tts" --add-data "$stage\whisper;whisper" `
  --add-data "$src\branding\spatial-unleash.ico;branding" --add-data "$src\licences;licences" `
  --collect-all onnxruntime --hidden-import smart_engine --hidden-import atmos --hidden-import atmos_tables --exclude-module torch --exclude-module PIL --exclude-module tkinter --log-level WARN "$src\unleash_app.py"
if ($LASTEXITCODE) { throw 'PyInstaller failed' }
& "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe" /Q "/DAppVersion=$Version" "/DSrcDist=$work\dist\Spatial UNLEASH" "/DOut=$Out" "$PSScriptRoot\spatial-unleash.iss"
if ($LASTEXITCODE) { throw 'Inno Setup failed' }
Get-ChildItem "$Out\*.exe" | ForEach-Object { "{0}  {1:N0} MB" -f $_.Name, ($_.Length / 1MB) }

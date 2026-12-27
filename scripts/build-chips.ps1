# Rebuild all Wokwi Custom Chips (.chip.c -> .chip.wasm) using wokwi-cli
$ErrorActionPreference = 'Stop'

$cli = Get-Command wokwi-cli -ErrorAction SilentlyContinue
if ($cli) {
    $wokwiCli = $cli.Source
} elseif (Test-Path "$env:USERPROFILE\.wokwi\bin\wokwi-cli.exe") {
    $wokwiCli = "$env:USERPROFILE\.wokwi\bin\wokwi-cli.exe"
} else {
    Write-Error "wokwi-cli not found. Install from https://docs.wokwi.com/wokwi-cli/installation"
    exit 1
}

$chips = @("cell-18650", "tp4056", "ksd9700", "discharge-load", "ina219", "ds18b20")
foreach ($c in $chips) {
    Write-Host "Compiling chips\$c.chip.c -> chips\$c.chip.wasm ..."
    & $wokwiCli chip compile "chips\$c.chip.c" -o "chips\$c.chip.wasm"
}
Write-Host "All 6 custom chips compiled successfully!"

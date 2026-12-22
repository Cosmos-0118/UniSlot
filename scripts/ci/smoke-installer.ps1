# Installs the built setup.exe silently, checks the app and its solver run, then uninstalls.
param([Parameter(Mandatory)][string]$Setup)
$ErrorActionPreference = 'Stop'

$dir = Join-Path ([IO.Path]::GetTempPath()) "unislot-smoke-$PID"
# NSIS wants /D last and unquoted.
$install = Start-Process -FilePath (Resolve-Path $Setup) -ArgumentList '/S', "/D=$dir" -Wait -PassThru
if ($install.ExitCode -ne 0) { throw "The installer exited with code $($install.ExitCode)." }
foreach ($file in 'unislot.exe', 'unislot-solver.exe', 'uninstall.exe') {
    if (-not (Test-Path (Join-Path $dir $file))) { throw "Not installed: $file" }
}

# One tiny solve proves the self-contained runtime and the OR-Tools native libraries load from the install.
$request = '{"seed":1,"workers":1,"time_limit":10,"courses":[{"domain":[0,1],"hint":-1}],"faculty":[],"phase1":[{"courses":[0],"groups":[],"pairs":[],"cuts":[],"symmetry":[],"phase1_components":[]}],"phase2":[]}'
$info = [Diagnostics.ProcessStartInfo]::new((Join-Path $dir 'unislot-solver.exe'))
$info.UseShellExecute = $false
$info.RedirectStandardInput = $true
$info.RedirectStandardOutput = $true
$solver = [Diagnostics.Process]::Start($info)
$output = $solver.StandardOutput.ReadToEndAsync()
# Stdin stays open until it exits: closing it tells the solver to stop.
$solver.StandardInput.WriteLine($request)
$solver.StandardInput.Flush()
if (-not $solver.WaitForExit(60000)) { $solver.Kill(); throw 'The solver did not finish within 60 s.' }
$text = $output.GetAwaiter().GetResult()
Write-Host $text
if ($solver.ExitCode -ne 0 -or $text -notmatch '"type":"result"') { throw "The solver failed with code $($solver.ExitCode)." }

$app = Start-Process -FilePath (Join-Path $dir 'unislot.exe') -PassThru
Start-Sleep -Seconds 10
if ($app.HasExited) { throw "The app exited on start-up with code $($app.ExitCode)." }
Stop-Process -Id $app.Id -Force
$app.WaitForExit()

# _?= makes the NSIS uninstaller run in place, so -Wait covers it.
$uninstall = Start-Process -FilePath (Join-Path $dir 'uninstall.exe') -ArgumentList '/S', "_?=$dir" -Wait -PassThru
if ($uninstall.ExitCode -ne 0) { throw "The uninstaller exited with code $($uninstall.ExitCode)." }
if (Test-Path (Join-Path $dir 'unislot.exe')) { throw 'The app is still there after uninstalling.' }
Write-Host 'Installer smoke test passed.'

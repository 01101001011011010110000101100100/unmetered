# Measures one run: seconds, peak memory and peak graphics memory of the program.
param($Exe, $In, $Out, $Model, $Gpu = 0, $Tile = 0)
$watch = [Diagnostics.Stopwatch]::StartNew()
$p = Start-Process $Exe -ArgumentList "-i `"$In`" -o `"$Out`" -n $Model -s 4 -g $Gpu -t $Tile" -WorkingDirectory (Split-Path $Exe) -PassThru -WindowStyle Hidden -RedirectStandardError "$Out.log"
$null = $p.Handle
$ram = 0; $vram = 0
while (-not $p.HasExited) {
  try { $p.Refresh(); $ram = [math]::Max($ram, $p.PeakWorkingSet64) } catch {}
  $c = Get-Counter "\GPU Process Memory(pid_$($p.Id)_*)\Dedicated Usage" -ErrorAction SilentlyContinue
  if ($c) { $vram = [math]::Max($vram, ($c.CounterSamples | Measure-Object CookedValue -Sum).Sum) }
  Start-Sleep -Milliseconds 100
}
$ok = (Test-Path $Out) -and (Get-Item $Out).Length -gt 0
"{0,-24} gpu{1} tile{2,-4} {3,7:n1} s  RAM {4,6:n0} MB  VRAM {5,6:n0} MB  exit {6}  file {7}" -f $Model, $Gpu, $Tile, $watch.Elapsed.TotalSeconds, ($ram/1MB), ($vram/1MB), $p.ExitCode, $ok

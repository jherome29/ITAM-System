# Runs load, stress and soak back to back on the THROWAWAY perf stack (docker-compose.perf.yml), sampling
# backend/postgres CPU and memory every 15 s into results/docker-stats-<scenario>.csv, tagging cleanup between
# runs, and aborting if C: free space drops below 1 GB (a full C: is what crashed Docker Desktop once already).
#   powershell -File chapter4\qa\perf\run-all.ps1        (from the repo root)
$ErrorActionPreference = 'Continue'
$root = (Resolve-Path "$PSScriptRoot\..\..\..").Path
$res = Join-Path $PSScriptRoot 'results'
New-Item -ItemType Directory -Force $res | Out-Null

function Free-GB { [math]::Round((Get-PSDrive C).Free / 1GB, 2) }

function Clean-Tagged {
  Get-Content (Join-Path $PSScriptRoot 'cleanup-jmeter.sql') -Raw | docker exec -i aimrs_perf_postgres psql -U aimrs_perf -d aimrs_perf -q | Out-Null
}

foreach ($scenario in @('load', 'stress', 'soak')) {
  if ((Free-GB) -lt 1) { "ABORT: C: free space $(Free-GB) GB < 1 GB before $scenario" | Tee-Object (Join-Path $res 'ABORTED.txt'); break }
  "$(Get-Date -Format s) start $scenario (C: free $(Free-GB) GB)" | Add-Content (Join-Path $res 'run-all.log')
  Clean-Tagged
  $statsFile = Join-Path $res "docker-stats-$scenario.csv"
  'time,container,cpu,mem' | Set-Content $statsFile
  $job = Start-Job -ArgumentList $statsFile -ScriptBlock {
    param($f)
    while ($true) {
      $t = Get-Date -Format s
      docker stats --no-stream --format '{{.Name}},{{.CPUPerc}},{{.MemUsage}}' aimrs_perf_backend aimrs_perf_postgres 2>$null |
        ForEach-Object { "$t,$_" } | Add-Content $f
      Start-Sleep -Seconds 15
    }
  }
  Push-Location $root
  node chapter4\qa\perf\run-perf.ts $scenario *> (Join-Path $res "run-$scenario.out")
  Pop-Location
  Stop-Job $job; Remove-Job $job -Force
  "$(Get-Date -Format s) done $scenario exit $LASTEXITCODE (C: free $(Free-GB) GB)" | Add-Content (Join-Path $res 'run-all.log')
}
"$(Get-Date -Format s) ALL DONE" | Add-Content (Join-Path $res 'run-all.log')

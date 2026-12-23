# Muniment first-run helper (PowerShell 5.1 safe)
# Usage: .\muniment.ps1 [serve|test|demo|status]

param([string]$cmd = 'serve')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  $node = 'C:\Program Files\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1218-836-0_26.1218.836.0_x64__3k8sg7r9htsxt\dependencies\node\bin\node.exe'
  if (-not (Test-Path $node)) { Write-Error 'Node not found on PATH or bundled runtime path'; exit 1 }
} else { $node = $node.Source }

switch ($cmd) {
  'test'   { & $node --test tests\*.test.mjs }
  'demo'   { & $node scripts\demo-loop.mjs }
  'status' { & $node src\mun-view.mjs }
  'launch' { & $node src\mun-launch.mjs list }
  'serve'  {
    Write-Host 'Muniment dashboard -> http://127.0.0.1:4173'
    & $node src\mun-serve.mjs
  }
  default  { Write-Host 'usage: .\muniment.ps1 [serve|test|demo|status|launch]' }
}

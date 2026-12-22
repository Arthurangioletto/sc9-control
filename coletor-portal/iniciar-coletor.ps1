$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$mutex = New-Object Threading.Mutex($false, 'Local\SC9PortalCollector')
if (!$mutex.WaitOne(0)) { Write-Host 'O coletor já está em execução.'; exit 0 }
$serverProcess = $null
function Open-Secret([string]$cipher) {
  $secure = ConvertTo-SecureString $cipher
  return [Net.NetworkCredential]::new('', $secure).Password
}
try {
  $config = Get-Content -LiteralPath (Join-Path $PSScriptRoot '.collector-config.json') -Raw | ConvertFrom-Json
  $env:SC9_URL = $config.url
  $env:PORTAL_INGEST_TOKEN = Open-Secret $config.token
  $env:APP_PASSWORD = Open-Secret $config.password
  $env:SESSION_SECRET = Open-Secret $config.sessionSecret
  $env:PORTAL_INTERVAL_SECONDS = '100'
  $node = (Get-Command node).Source
  $target = [Uri]$env:SC9_URL
  if ($target.Host -in @('127.0.0.1', 'localhost', '::1')) {
    $env:PORT = [string]$target.Port
    $serverProcess = Start-Process -FilePath $node -ArgumentList 'server.js' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
  }
  & $node collector.js
  $collectorExitCode = $LASTEXITCODE
} finally {
  if ($serverProcess -and !$serverProcess.HasExited) { Stop-Process -Id $serverProcess.Id }
  Remove-Item Env:PORTAL_INGEST_TOKEN,Env:APP_PASSWORD,Env:SESSION_SECRET -ErrorAction SilentlyContinue
  $mutex.ReleaseMutex(); $mutex.Dispose()
}
exit $collectorExitCode

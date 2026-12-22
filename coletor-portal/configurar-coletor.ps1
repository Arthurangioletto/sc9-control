param([string]$Sc9Url = 'http://127.0.0.1:3000', [switch]$AutoStart, [string]$DependenciesArchive)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (!(Get-Command node -ErrorAction SilentlyContinue)) { throw 'Instale o Node.js 22.13 ou superior.' }
& node -e "if(require('node:process').versions.node.split('.').map(Number).slice(0,2).reduce((a,b)=>a*1000+b)<22013)process.exit(1)"
if ($LASTEXITCODE -ne 0) { throw 'Requer Node.js 22.13 ou superior.' }
if ($DependenciesArchive) {
  $archive = (Resolve-Path -LiteralPath $DependenciesArchive).Path
  # Artefato produzido e testado pelo workflow Windows do próprio repositório.
  $expected = '5dba9c96ad64c0f8dd2795a1d8abfc97481f27bd2bb86ab307343cef3d76945d'
  if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected) { throw 'O pacote não corresponde ao artefato Windows validado.' }
  $offlineDir = Join-Path $PSScriptRoot 'test-results\offline-dependencies'
  Expand-Archive -LiteralPath $archive -DestinationPath $offlineDir -Force
  $dependencies = Join-Path $offlineDir 'sc9-windows-dependencies.zip'
  if (!(Test-Path -LiteralPath $dependencies)) { throw 'Arquivo de dependências não encontrado no pacote.' }
  Expand-Archive -LiteralPath $dependencies -DestinationPath $PSScriptRoot -Force
} else {
  & npm.cmd install --ignore-scripts
  if ($LASTEXITCODE -ne 0) { throw 'Não foi possível acessar o npm. Use -DependenciesArchive com o pacote validado no GitHub Actions.' }
}
& node -e "Promise.all([import('api-anything'),import('playwright-core')]).catch(()=>process.exit(1))"
if ($LASTEXITCODE -ne 0) { throw 'As dependências não ficaram disponíveis.' }
function New-Secret {
  $bytes = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  return [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
}
$configFile = Join-Path $PSScriptRoot '.collector-config.json'
$existing = if (Test-Path -LiteralPath $configFile) { Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json } else { $null }
if (!$existing -or $existing.url -ne $Sc9Url) {
  $destination = [Uri]$Sc9Url
  $localServer = $destination.Host -in @('127.0.0.1', 'localhost', '::1')
  if (!$localServer -and $destination.Scheme -ne 'https') { throw 'O SC9 remoto precisa usar HTTPS.' }
  if ($localServer) {
    $token = ConvertTo-SecureString (New-Secret) -AsPlainText -Force
    $password = Read-Host 'Defina a senha do SC9 local' -AsSecureString
  } else {
    $token = Read-Host 'Cole a mesma PORTAL_INGEST_TOKEN configurada no Render' -AsSecureString
    if ([Net.NetworkCredential]::new('', $token).Password.Length -lt 32) { throw 'A chave precisa ter pelo menos 32 caracteres.' }
    $password = ConvertTo-SecureString (New-Secret) -AsPlainText -Force
  }
  $config = @{
    url = $Sc9Url
    token = ($token | ConvertFrom-SecureString)
    password = ($password | ConvertFrom-SecureString)
    sessionSecret = (ConvertTo-SecureString (New-Secret) -AsPlainText -Force | ConvertFrom-SecureString)
  }
  $config | ConvertTo-Json | Set-Content -LiteralPath $configFile -Encoding UTF8
}
if ($AutoStart) {
  # Somente o usuário conectado: Chrome e MFA exigem uma sessão interativa.
  $launcher = Join-Path $PSScriptRoot 'iniciar-coletor.ps1'
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -File "' + $launcher + '"') -WorkingDirectory $PSScriptRoot
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User ([Security.Principal.WindowsIdentity]::GetCurrent().Name)
  $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
  Register-ScheduledTask -TaskName 'SC9 Portal Collector' -Action $action -Trigger $trigger -Settings $settings -Description 'Atualiza o SC9 usando a sessão autorizada do portal.' | Out-Null
}
Write-Host 'Configuração salva, protegida pelo usuário Windows. Execute iniciar-coletor.ps1 e faça o primeiro login no Chrome.'

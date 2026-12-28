param(
  [Parameter(Position=0)][string]$File,
  [Parameter(Position=1)][AllowEmptyString()][ValidateSet('', 'stop', 'overwrite', 'append')][string]$Mode = 'stop',
  [switch]$Setup,
  [switch]$Forget
)

$ErrorActionPreference = 'Stop'
$store = Join-Path $env:LOCALAPPDATA 'ODB-Cruise'
$path = Join-Path $store 'upload.xml'
if ($Forget) {
  if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path }
  return
}
if ($Setup) {
  [void](New-Item -ItemType Directory -Force -Path $store)
  $secret = Read-Host 'Paste upload token (with or without Bearer prefix)' -AsSecureString
} else {
  if (!(Test-Path -LiteralPath $path)) { throw 'Run csr-upload.ps1 -Setup first.' }
  $secret = Import-Clixml -LiteralPath $path
}
$credential = New-Object System.Management.Automation.PSCredential('csr', $secret)
$token = $credential.GetNetworkCredential().Password.Trim() -replace '^Bearer ', ''
if ($token -cnotmatch '^csr_[A-Za-z0-9_-]{43}$') { throw 'Invalid token format.' }
if ($Setup) {
  $secret | Export-Clixml -LiteralPath $path
  Write-Host 'Saved for this Windows account and computer.'
  return
}
if (!$Mode) { $Mode = 'stop' }
$inputFile = Get-Item -LiteralPath $File
if ($inputFile -isnot [IO.FileInfo] -or $inputFile.Extension -notin '.xml','.json') {
  throw 'Select a CSR XML or JSON file.'
}

Add-Type -AssemblyName System.Net.Http
$handler = New-Object System.Net.Http.HttpClientHandler
$handler.AllowAutoRedirect = $false
$client = New-Object System.Net.Http.HttpClient($handler)
$form = New-Object System.Net.Http.MultipartFormDataContent
try {
  $client.DefaultRequestHeaders.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $token)
  $stream = $inputFile.OpenRead()
  $part = New-Object System.Net.Http.StreamContent($stream)
  $form.Add($part, 'data', ('report' + $inputFile.Extension))
  $form.Add((New-Object System.Net.Http.StringContent($Mode)), 'mode')
  $response = $client.PostAsync('https://api.odb.ntu.edu.tw/cruise/data/upload', $form).GetAwaiter().GetResult()
  if (!$response.IsSuccessStatusCode) { throw ('CSR upload failed. HTTP ' + [int]$response.StatusCode) }
  $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
} finally {
  if ($response) { $response.Dispose() }
  $form.Dispose()
  if ($stream) { $stream.Dispose() }
  $client.Dispose()
}

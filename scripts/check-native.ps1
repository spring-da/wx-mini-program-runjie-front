param([Parameter(Mandatory=$true)][string]$CompilerDirectory)
$ErrorActionPreference = 'Stop'
$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$cacheDir = Join-Path $projectRoot '.cache'
[System.IO.Directory]::CreateDirectory($cacheDir) | Out-Null
Push-Location (Join-Path $projectRoot 'miniprogram')
try {
  $templates = @(Get-ChildItem -Recurse -Filter '*.wxml' | ForEach-Object { './' + [System.IO.Path]::GetRelativePath((Get-Location).Path,$_.FullName).Replace('\','/') })
  & (Join-Path $CompilerDirectory 'wcc.exe') -o (Join-Path $cacheDir 'compiled-wxml.js') @templates
  if ($LASTEXITCODE -ne 0) { throw 'WXML compilation failed' }
  $styles = @(Get-ChildItem -Recurse -Filter '*.wxss' | ForEach-Object { './' + [System.IO.Path]::GetRelativePath((Get-Location).Path,$_.FullName).Replace('\','/') })
  & (Join-Path $CompilerDirectory 'wcsc.exe') -o (Join-Path $cacheDir 'compiled-wxss.js') @styles
  if ($LASTEXITCODE -ne 0) { throw 'WXSS compilation failed' }
  Write-Output 'Official WXML and WXSS compilation passed.'
} finally { Pop-Location }

param(
  [Parameter(Mandatory = $true)][string]$Source,
  [Parameter(Mandatory = $true)][string]$Destination
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$sourcePath = (Resolve-Path -LiteralPath $Source).Path
$destinationPath = [System.IO.Path]::GetFullPath($Destination)

if (Test-Path -LiteralPath $destinationPath) {
  Remove-Item -LiteralPath $destinationPath -Force
}

[System.IO.Compression.ZipFile]::CreateFromDirectory(
  $sourcePath,
  $destinationPath,
  [System.IO.Compression.CompressionLevel]::Optimal,
  $false
)

if (-not (Test-Path -LiteralPath $destinationPath)) {
  throw "压缩文件没有生成：$destinationPath"
}
$info = Get-Item -LiteralPath $destinationPath
Write-Output ("ZIP_OK {0} {1}" -f $info.Length, $destinationPath)

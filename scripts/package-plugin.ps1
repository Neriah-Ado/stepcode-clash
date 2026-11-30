param(
  [string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$PluginRoot = Join-Path $RepoRoot 'plugins\step-vpn'
$ManifestPath = Join-Path $PluginRoot 'step.plugin.json'

if (-not (Test-Path -LiteralPath $ManifestPath -PathType Leaf)) {
  throw "Plugin manifest not found: $ManifestPath"
}

$manifest = Get-Content -LiteralPath $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($manifest.id -ne 'step-vpn') {
  throw "Unexpected plugin id: $($manifest.id)"
}
$version = [string]$manifest.version
if ($version -notmatch '^\d+\.\d+\.\d+$') {
  throw "Invalid semantic version: $version"
}

if ([string]::IsNullOrWhiteSpace($OutputDirectory)) {
  $OutputDirectory = Join-Path $RepoRoot 'dist'
}
$OutputDirectory = [System.IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null

$StageRoot = Join-Path $OutputDirectory ('.stage-' + [System.IO.Path]::GetRandomFileName())
$PackageRoot = Join-Path $StageRoot 'step-vpn'
New-Item -ItemType Directory -Path $PackageRoot | Out-Null

try {
  $items = @('step.plugin.json', 'commands', 'server', 'skills', 'ui', 'core', 'README.md', 'CHANGELOG.md', 'LICENSE')
  foreach ($item in $items) {
    $source = Join-Path $PluginRoot $item
    if (-not (Test-Path -LiteralPath $source)) {
      throw "Required plugin item not found: $source"
    }
    Copy-Item -LiteralPath $source -Destination $PackageRoot -Recurse
  }

  $reparsePoint = Get-ChildItem -LiteralPath $PackageRoot -Recurse -Force |
    Where-Object { $_.Attributes -band [System.IO.FileAttributes]::ReparsePoint } |
    Select-Object -First 1
  if ($reparsePoint) {
    throw "Plugin package must not contain links or reparse points: $($reparsePoint.FullName)"
  }

  foreach ($skill in @($manifest.skills)) {
    if ([string]::IsNullOrWhiteSpace([string]$skill) -or $skill.EndsWith('.md')) {
      throw "Desktop import requires skill directories, not SKILL.md file paths: $skill"
    }
    $skillFile = Join-Path (Join-Path $PackageRoot $skill) 'SKILL.md'
    if (-not (Test-Path -LiteralPath $skillFile -PathType Leaf)) {
      throw "Skill entry is missing SKILL.md: $skill"
    }
  }

  foreach ($command in @($manifest.commands)) {
    $commandPath = Join-Path $PackageRoot $command
    if (-not (Test-Path -LiteralPath $commandPath -PathType Leaf) -or $command -notmatch '\.md$') {
      throw "Command entry is missing or not Markdown: $command"
    }
  }

  $server = $manifest.mcpServers.PSObject.Properties['step-vpn'].Value
  if (-not $server -or $server.command -ne 'node') {
    throw "Expected step-vpn MCP server to use node"
  }
  foreach ($arg in @($server.args)) {
    if ($arg -match '^[A-Za-z]:[\\/]' -or $arg -match '^[\\/]') {
      continue
    }
    $argPath = Join-Path $PackageRoot $arg
    if (-not (Test-Path -LiteralPath $argPath -PathType Leaf)) {
      throw "MCP server argument does not exist in the package: $arg"
    }
  }

  $coreManifestPath = Join-Path $PackageRoot 'core\manifest.json'
  if (-not (Test-Path -LiteralPath $coreManifestPath -PathType Leaf)) {
    throw 'Mihomo core manifest not found'
  }
  $coreManifest = Get-Content -LiteralPath $coreManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($coreManifest.name -ne 'mihomo' -or $coreManifest.version -notmatch '^v\d+\.\d+\.\d+$') {
    throw 'Invalid Mihomo core manifest'
  }
  $bundledCore = Join-Path $PackageRoot 'core\win32-x64\mihomo.exe'
  if (-not (Test-Path -LiteralPath $bundledCore -PathType Leaf)) {
    throw 'Bundled Mihomo Windows x64 core not found'
  }
  if (-not (Test-Path -LiteralPath (Join-Path $PackageRoot 'core\LICENSE.mihomo') -PathType Leaf)) {
    throw 'Mihomo license not found'
  }

  $ZipPath = Join-Path $OutputDirectory "step-vpn-$version.zip"
  if (Test-Path -LiteralPath $ZipPath) {
    Remove-Item -LiteralPath $ZipPath -Force
  }
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zipStream = [System.IO.File]::Open($ZipPath, [System.IO.FileMode]::CreateNew)
  $archive = [System.IO.Compression.ZipArchive]::new($zipStream, [System.IO.Compression.ZipArchiveMode]::Create, $true)
  try {
    Get-ChildItem -LiteralPath $PackageRoot -Recurse -File | ForEach-Object {
      $relative = $_.FullName.Substring($PackageRoot.Length).TrimStart([char[]]@('\', '/')).Replace('\', '/')
      $entryName = "step-vpn/$relative"
      [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $_.FullName, $entryName, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
  }
  finally {
    $archive.Dispose()
    $zipStream.Dispose()
  }

  $archive = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
  try {
    $entries = @($archive.Entries)
    if ($entries.Count -gt 6000) {
      throw 'Plugin ZIP exceeds the 6000-entry limit'
    }
    $expanded = ($entries | Measure-Object -Property Length -Sum).Sum
    if ($expanded -gt 64MB) {
      throw 'Plugin ZIP expands beyond 64 MiB'
    }
    $manifests = @($entries | Where-Object { $_.FullName -eq 'step-vpn/step.plugin.json' })
    if ($manifests.Count -ne 1) {
      throw 'Plugin ZIP must contain exactly one step-vpn/step.plugin.json'
    }
    $outside = @($entries | Where-Object { -not $_.FullName.StartsWith('step-vpn/') })
    if ($outside.Count -gt 0) {
      throw "Plugin ZIP contains files outside the plugin root: $($outside[0].FullName)"
    }
    $excluded = @($entries | Where-Object { $_.FullName -match '(?i)(^|/)(node_modules|\.git|\.env)(/|$)' })
    if ($excluded.Count -gt 0) {
      throw "Plugin ZIP contains excluded content: $($excluded[0].FullName)"
    }
  }
  finally {
    $archive.Dispose()
  }

  $zipInfo = Get-Item -LiteralPath $ZipPath
  if ($zipInfo.Length -gt 32MB) {
    Remove-Item -LiteralPath $ZipPath -Force
    throw 'Plugin ZIP exceeds the 32 MiB archive limit'
  }

  Write-Output $zipInfo.FullName
}
finally {
  if (Test-Path -LiteralPath $StageRoot) {
    Remove-Item -LiteralPath $StageRoot -Recurse -Force
  }
}

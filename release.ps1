# Slate: build and publish the version in package.json as a GitHub Release.
# Installed copies of Slate pick it up automatically. Double-click release.bat to run.
$ErrorActionPreference = 'Continue'  # native tools report via exit codes
Set-Location $PSScriptRoot

function Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }

try {
  $version = (Get-Content package.json -Raw | ConvertFrom-Json).version
  $tag = "v$version"
  Write-Host "Releasing Slate $tag" -ForegroundColor White

  $wf = '.github\workflows\release.yml'
  if ((Test-Path $wf) -and (Select-String -Path $wf -Pattern 'tags:' -Quiet)) {
    throw "Replace $wf with ..\slate-release.yml first (the old workflow would overwrite this release's installer)."
  }

  foreach ($cmd in 'node','git','gh') {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { throw "$cmd not found. Run publish.bat once first." }
  }
  gh auth status 2>$null | Out-Null
  if ($LASTEXITCODE -ne 0) { gh auth login --web --git-protocol https --hostname github.com; if ($LASTEXITCODE -ne 0) { throw 'GitHub sign-in did not finish.' } }

  gh release view $tag 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) { throw "$tag is already released. Bump the version in package.json first." }

  Step 'Installing dependencies'
  npm ci
  if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }

  Step "Building $tag"
  Remove-Item dist -Recurse -Force -ErrorAction SilentlyContinue
  npm run dist
  if ($LASTEXITCODE -ne 0) { throw 'Build failed' }

  $assets = @(
    "dist\Slate-Setup-$version.exe",
    "dist\Slate-Setup-$version.exe.blockmap",
    "dist\latest.yml",
    "dist\Slate-$version-win.zip"
  )
  foreach ($a in $assets) { if (-not (Test-Path $a)) { throw "Missing build output: $a" } }

  Step 'Committing and pushing'
  git add -A
  git diff --cached --quiet
  if ($LASTEXITCODE -ne 0) { git commit -m "Release $tag" | Out-Null }
  if (-not (git tag -l $tag)) { git tag $tag }
  git push origin HEAD
  if ($LASTEXITCODE -ne 0) { throw 'git push failed' }
  git push origin $tag
  if ($LASTEXITCODE -ne 0) { throw 'pushing the tag failed' }

  Step "Publishing release $tag"
  gh release create $tag @assets --title "Slate $version" --generate-notes
  if ($LASTEXITCODE -ne 0) { throw 'Creating the release failed' }

  $repo = gh repo view --json url --jq .url
  Write-Host "`nReleased $tag  ->  $repo/releases/tag/$tag" -ForegroundColor Green
  Write-Host 'Installed copies of Slate will download it within a few hours (or via Settings > Check for updates).'
  $go = Read-Host "Install $tag on this PC now? (y/n)"
  if ($go -eq 'y') { Start-Process (Resolve-Path "dist\Slate-Setup-$version.exe") }
}
catch {
  Write-Host "`nStopped: $($_.Exception.Message)" -ForegroundColor Red
}
Read-Host "`nPress Enter to close"

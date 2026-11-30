# Slate: build the Windows installer and publish to a new public GitHub repo.
# Double-click publish.bat to run this.
$ErrorActionPreference = 'Continue'  # native tools report via exit codes
Set-Location $PSScriptRoot
$RepoName = 'slate'

function Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
}
function Ensure($cmd, $wingetId) {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
    Step "Installing $wingetId"
    winget install --id $wingetId -e --silent --accept-package-agreements --accept-source-agreements
    Refresh-Path
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { throw "$cmd still not found. Close this window and run publish.bat again." }
  }
}

try {
  Step 'Checking tools'
  Ensure 'node' 'OpenJS.NodeJS.LTS'
  Ensure 'git'  'Git.Git'
  Ensure 'gh'   'GitHub.cli'
  Write-Host "node $(node -v), $(git --version)"

  Step 'Checking GitHub sign-in'
  gh auth status 2>$null | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Write-Host 'A browser window will open so you can sign in to GitHub.' -ForegroundColor Yellow
    gh auth login --web --git-protocol https --hostname github.com
    if ($LASTEXITCODE -ne 0) { throw 'GitHub sign-in did not finish.' }
  }
  gh auth setup-git | Out-Null
  $user = gh api user --jq .login
  Write-Host "Signed in as $user"

  Step 'Installing dependencies'
  npm ci
  if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }

  Step 'Building Slate (installer + zip)'
  npm run dist
  if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
  $installer = Get-ChildItem dist\Slate-Setup-*.exe | Select-Object -First 1
  $zip = Get-ChildItem dist\Slate-*-win.zip | Select-Object -First 1
  Write-Host "Built $($installer.Name) and $($zip.Name)"

  Step 'Committing'
  if (-not (git config user.name))  { git config user.name $user }
  if (-not (git config user.email)) { git config user.email "$user@users.noreply.github.com" }
  git add -A
  git diff --cached --quiet
  if ($LASTEXITCODE -ne 0) { git commit -m 'Add publish script' | Out-Null }

  Step "Creating github.com/$user/$RepoName"
  gh repo view "$user/$RepoName" 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) { throw "You already have a repo named '$RepoName'. Change `$RepoName at the top of publish.ps1 and run again." }
  gh repo create $RepoName --public --source . --remote origin --push --description 'A calm, dark, minimal to-do list for Windows that Claude can read and update.'
  if ($LASTEXITCODE -ne 0) { throw 'Repo creation failed' }

  Step 'Publishing release v1.0.0'
  gh release create v1.0.0 $installer.FullName $zip.FullName --title 'Slate 1.0.0' --notes 'First release. Download Slate-Setup-1.0.0.exe and run it.'

  Write-Host "`nDone! https://github.com/$user/$RepoName" -ForegroundColor Green
  Write-Host "Installer: $($installer.FullName)" -ForegroundColor Green
  $go = Read-Host 'Install Slate now? (y/n)'
  if ($go -eq 'y') { Start-Process $installer.FullName }
}
catch {
  Write-Host "`nStopped: $($_.Exception.Message)" -ForegroundColor Red
}
Read-Host "`nPress Enter to close"

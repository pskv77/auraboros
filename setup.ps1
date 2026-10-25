$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    foreach ($auraborosCommand in @('uv', 'node', 'npm.cmd')) {
        if (-not (Get-Command $auraborosCommand -ErrorAction SilentlyContinue)) {
            throw "Missing $auraborosCommand. Install uv and Node.js 24.19+ with npm first."
        }
    }
    $auraborosNodeVersion = [version]((& node --version).TrimStart('v'))
    if ($auraborosNodeVersion -lt [version]'24.19.0') {
        throw "Node.js 24.19+ is required; found $auraborosNodeVersion. Update Node.js and rerun setup."
    }
    & uv sync --locked
    if ($LASTEXITCODE -ne 0) { throw 'Python dependency installation failed' }
    Push-Location backend
    try {
        & npm.cmd ci --no-audit --no-fund --cache (Join-Path $PSScriptRoot '.cache\npm')
        if ($LASTEXITCODE -ne 0) { throw 'Backend installation failed' }
        & npm.cmd run prepare:runtime
        if ($LASTEXITCODE -ne 0) { throw 'Backend preparation failed' }
    } finally { Pop-Location }
    & uv run --locked poe hooks:install
    if ($LASTEXITCODE -ne 0) { throw 'Git hook installation failed' }
} finally { Pop-Location }

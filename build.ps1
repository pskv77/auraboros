$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    $auraborosNodeVersion = [version]((& node --version).TrimStart('v'))
    if ($auraborosNodeVersion -lt [version]'24.19.0') { throw 'Node.js 24.19+ is required. Run setup.ps1 after updating Node.js.' }
    $auraborosBackend = Join-Path $PSScriptRoot 'backend'
    $auraborosStage = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'build\backend-production'))
    $auraborosWorkspace = (Resolve-Path -LiteralPath $PSScriptRoot).Path.TrimEnd('\') + '\'
    if (-not $auraborosStage.StartsWith($auraborosWorkspace, [StringComparison]::OrdinalIgnoreCase)) { throw 'Backend staging path escaped the workspace' }
    if (Test-Path -LiteralPath $auraborosStage) { Remove-Item -LiteralPath $auraborosStage -Recurse -Force }
    New-Item -ItemType Directory -Path $auraborosStage -Force | Out-Null
    foreach ($auraborosFile in @('bridge.mjs', 'turn.mjs', 'learning.mjs', 'factcheck.mjs', 'research.mjs', 'research-process.mjs', 'research-providers.mjs', 'web-reader.mjs', 'web-extract.mjs', 'prepare.mjs', 'package.json', 'package-lock.json', '.npmrc')) {
        Copy-Item -LiteralPath (Join-Path $auraborosBackend $auraborosFile) -Destination $auraborosStage
    }
    Copy-Item -LiteralPath (Join-Path $auraborosBackend 'types') -Destination $auraborosStage -Recurse
    Copy-Item -LiteralPath (Join-Path $auraborosBackend 'skills') -Destination $auraborosStage -Recurse
    Push-Location $auraborosStage
    try {
        & npm.cmd ci --omit=dev --no-audit --no-fund --cache (Join-Path $PSScriptRoot '.cache\npm')
        if ($LASTEXITCODE -ne 0) { throw 'Production backend installation failed' }
        & npm.cmd run prepare:runtime
        if ($LASTEXITCODE -ne 0) { throw 'Production backend preparation failed' }
    } finally { Pop-Location }
    & uv run --locked --group build python -m PyInstaller --noconfirm --onedir --windowed --name Auraboros --add-data 'app/qml;qml' --add-data 'app/fonts;fonts' --add-data 'THIRD_PARTY_NOTICES.md;.' --add-data 'licenses;licenses' app/main.py
    if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
    # Qt uses the ICU shipped with Windows. PyInstaller may discover an
    # incompatible ICU from another tool on the developer's PATH (e.g. Poppler).
    $auraborosBundle = Join-Path $PSScriptRoot 'dist\Auraboros\_internal'
    $auraborosIcu = Join-Path $auraborosBundle 'icuuc.dll'
    if (Test-Path -LiteralPath $auraborosIcu) { Remove-Item -LiteralPath $auraborosIcu }
    Get-ChildItem -LiteralPath $auraborosBundle -Filter 'icudt*.dll' -File | ForEach-Object { Remove-Item -LiteralPath $_.FullName }
    $auraborosBackendTarget = Join-Path $auraborosBundle 'backend'
    $auraborosBackendTarget = [IO.Path]::GetFullPath($auraborosBackendTarget)
    if (-not $auraborosBackendTarget.StartsWith($auraborosWorkspace, [StringComparison]::OrdinalIgnoreCase)) { throw 'Backend bundle path escaped the workspace' }
    if (Test-Path -LiteralPath $auraborosBackendTarget) { Remove-Item -LiteralPath $auraborosBackendTarget -Recurse -Force }
    # Keep the unmodified Claude binary in its official package; omit its
    # duplicate optional-platform package and development-only tests.
    & robocopy $auraborosStage $auraborosBackendTarget /E /XD (Join-Path $auraborosStage 'types') (Join-Path $auraborosStage 'node_modules\@anthropic-ai\claude-code-win32-x64') (Join-Path $auraborosStage 'node_modules\.bin') /XF '*.d.mts' /NFL /NDL /NJH /NJS /NP
    if ($LASTEXITCODE -ge 8) { throw 'Backend packaging failed' }
} finally {
    Pop-Location
}
exit 0

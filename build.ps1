$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    if (-not (Test-Path -LiteralPath 'backend\bin\node.exe')) { throw 'Prepare backend first: npm ci in backend, then node backend/prepare.mjs' }
    & '.\.venv\Scripts\python.exe' -m PyInstaller --noconfirm --onedir --windowed --name Auraboros --add-data 'app/qml;qml' --add-data 'app/fonts;fonts' --add-data 'THIRD_PARTY_NOTICES.md;.' --add-data 'licenses;licenses' app/main.py
    if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
    # Qt uses the ICU shipped with Windows. PyInstaller may discover an
    # incompatible ICU from another tool on the developer's PATH (e.g. Poppler).
    $auraborosBundle = Join-Path $PSScriptRoot 'dist\Auraboros\_internal'
    $auraborosIcu = Join-Path $auraborosBundle 'icuuc.dll'
    if (Test-Path -LiteralPath $auraborosIcu) { Remove-Item -LiteralPath $auraborosIcu }
    Get-ChildItem -LiteralPath $auraborosBundle -Filter 'icudt*.dll' -File | ForEach-Object { Remove-Item -LiteralPath $_.FullName }
    $auraborosBackend = Join-Path $PSScriptRoot 'backend'
    $auraborosBackendTarget = Join-Path $auraborosBundle 'backend'
    # Keep the unmodified Claude binary in its official package; omit its
    # duplicate optional-platform package and development-only tests.
    & robocopy $auraborosBackend $auraborosBackendTarget /E /XD (Join-Path $auraborosBackend 'test') (Join-Path $auraborosBackend 'node_modules\@anthropic-ai\claude-code-win32-x64') (Join-Path $auraborosBackend 'node_modules\.bin') /NFL /NDL /NJH /NJS /NP
    if ($LASTEXITCODE -ge 8) { throw 'Backend packaging failed' }
} finally {
    Pop-Location
}
exit 0

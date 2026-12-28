# Run all three services locally, with separated UI surfaces and an isolated customer mode.
[CmdletBinding()]
param([switch]$SkipBuild)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$frontend = Join-Path $root 'frontend'
$envFile = Join-Path $root '.env'
$logDir = Join-Path $root 'logs/local'
$services = @()
$oldSurface = $env:OMNIFEX_UI_SURFACE
$oldPythonPath = $env:PYTHONPATH
$oldApi = $env:NEXT_PUBLIC_API_BASE_URL
$oldCustomer = $env:NEXT_PUBLIC_CUSTOMER_URL

function Start-ServiceProcess {
    param([string]$Name, [string]$Executable, [string[]]$Arguments, [string]$Directory)
    Start-Process -FilePath $Executable -ArgumentList $Arguments -WorkingDirectory $Directory -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $logDir "$Name.out.log") -RedirectStandardError (Join-Path $logDir "$Name.err.log")
}

try {
    foreach ($port in @(3000, 3001, 8000)) {
        if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
            throw "Port $port is occupied. Stop that service before starting the split stack."
        }
    }
    if (!(Test-Path -LiteralPath $envFile)) {
        $key = & (Join-Path $root '.venv/Scripts/python.exe') -c "import secrets; print(secrets.token_urlsafe(48))"
        if ($LASTEXITCODE -ne 0 -or $key.Length -lt 32) { throw 'Could not generate the local operator key.' }
        $template = Get-Content -LiteralPath (Join-Path $root '.env.example') -Raw
        $template = $template -replace '(?m)^OMNIFEX_ADMIN_KEY=[^\r\n]*', "OMNIFEX_ADMIN_KEY=$key" -replace '(?m)^SAAS_MODE=false(?=\r?$)', 'SAAS_MODE=true'
        [System.IO.File]::WriteAllText($envFile, $template, [System.Text.UTF8Encoding]::new($false))
        Write-Host 'Created a local .env with a random operator key and customer account mode. Do not commit it.'
    }
    New-Item -ItemType Directory -Force -Path $logDir | Out-Null

    $env:NEXT_PUBLIC_API_BASE_URL = 'http://127.0.0.1:8000'
    $env:NEXT_PUBLIC_CUSTOMER_URL = 'http://127.0.0.1:3000'
    if (!$SkipBuild) {
        Push-Location $frontend
        try {
            & npm.cmd run build
            if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
        } finally { Pop-Location }
    }
    if (!(Test-Path (Join-Path $frontend '.next/BUILD_ID'))) { throw 'Run npm run build first.' }

    $env:PYTHONPATH = 'backend;.'
    $services += Start-ServiceProcess 'api' (Join-Path $root '.venv/Scripts/python.exe') @('-m','uvicorn','app.main:app','--host','127.0.0.1','--port','8000') $root
    $node = (Get-Command node.exe).Source
    $env:OMNIFEX_UI_SURFACE = 'customer'
    $services += Start-ServiceProcess 'customer' $node @('node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','3000') $frontend
    $env:OMNIFEX_UI_SURFACE = 'operator'
    $services += Start-ServiceProcess 'operator' $node @('node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','3001') $frontend

    $ready = $false
    for ($attempt = 0; $attempt -lt 45; $attempt++) {
        if ($services | Where-Object { $_.HasExited }) { throw "A service exited during startup. Check $logDir." }
        try {
            foreach ($url in @('http://127.0.0.1:8000/api/health','http://127.0.0.1:3000/','http://127.0.0.1:3001/admin')) {
                $null = Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 2
            }
            $ready = $true
            break
        } catch { Start-Sleep -Seconds 1 }
    }
    if (!$ready) { throw "Service readiness checks failed. Check $logDir." }
    try {
        $null = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3000/admin' -TimeoutSec 3
        throw 'Customer surface unexpectedly served the operator route.'
    } catch {
        if (!$_.Exception.Response -or [int]$_.Exception.Response.StatusCode -ne 404) { throw }
    }
    Write-Host 'Customer: http://127.0.0.1:3000/'
    Write-Host 'Operator: http://127.0.0.1:3001/admin'
    Write-Host 'API:      http://127.0.0.1:8000/docs'
    Write-Host 'Enter OMNIFEX_ADMIN_KEY from your local .env to create customer accounts.'
    Write-Host 'Press Ctrl+C to stop all three services.'
    while ($true) {
        Start-Sleep -Seconds 2
        if ($services | Where-Object { $_.HasExited }) { throw "A service stopped. Check $logDir." }
    }
} finally {
    foreach ($service in $services) {
        if (!$service.HasExited) { Stop-Process -InputObject $service -ErrorAction SilentlyContinue }
    }
    $env:OMNIFEX_UI_SURFACE = $oldSurface
    $env:PYTHONPATH = $oldPythonPath
    $env:NEXT_PUBLIC_API_BASE_URL = $oldApi
    $env:NEXT_PUBLIC_CUSTOMER_URL = $oldCustomer
}

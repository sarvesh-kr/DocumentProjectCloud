param(
    [string]$ProjectRoot = "."
)

$ErrorActionPreference = "Stop"

function Read-EnvFile {
    param([string]$Path)

    $map = @{}
    foreach ($line in Get-Content -Path $Path) {
        $trimmed = $line.Trim()
        if ([string]::IsNullOrWhiteSpace($trimmed) -or $trimmed.StartsWith("#")) {
            continue
        }
        $parts = $trimmed.Split("=", 2)
        if ($parts.Count -ne 2) {
            continue
        }
        $key = $parts[0].Trim()
        $value = $parts[1].Trim()
        $map[$key] = $value
    }
    return $map
}

function Assert-HasValue {
    param(
        [hashtable]$Map,
        [string]$Key,
        [string]$FilePath
    )

    if (-not $Map.ContainsKey($Key) -or [string]::IsNullOrWhiteSpace($Map[$Key])) {
        throw "Missing required key '$Key' in $FilePath"
    }
}

function Assert-NotPlaceholder {
    param(
        [string]$Value,
        [string]$Key,
        [string]$FilePath,
        [string[]]$BlockedValues
    )

    foreach ($blocked in $BlockedValues) {
        if ($Value -eq $blocked) {
            throw "Key '$Key' in $FilePath still uses blocked placeholder value '$blocked'"
        }
    }
    if ($Value -match "replace-with") {
        throw "Key '$Key' in $FilePath still contains placeholder pattern 'replace-with'"
    }
}

$root = (Resolve-Path $ProjectRoot).Path
$backendProdEnv = Join-Path $root "backend/.env.production"
$frontendProdEnv = Join-Path $root "frontend/.env.production"

if (-not (Test-Path $backendProdEnv)) {
    throw "Missing backend production env file: $backendProdEnv"
}
if (-not (Test-Path $frontendProdEnv)) {
    throw "Missing frontend production env file: $frontendProdEnv"
}

$backend = Read-EnvFile -Path $backendProdEnv
$frontend = Read-EnvFile -Path $frontendProdEnv

Assert-HasValue -Map $backend -Key "ENVIRONMENT" -FilePath $backendProdEnv
Assert-HasValue -Map $backend -Key "SECRET_KEY" -FilePath $backendProdEnv
Assert-HasValue -Map $backend -Key "ENCRYPTION_KEY" -FilePath $backendProdEnv
Assert-HasValue -Map $backend -Key "DATABASE_URL" -FilePath $backendProdEnv
Assert-HasValue -Map $backend -Key "CORS_ORIGINS" -FilePath $backendProdEnv
Assert-HasValue -Map $backend -Key "TRUSTED_HOSTS" -FilePath $backendProdEnv
Assert-HasValue -Map $backend -Key "METRICS_ENABLED" -FilePath $backendProdEnv

if ($backend["ENVIRONMENT"].ToLowerInvariant() -notin @("production", "prod")) {
    throw "ENVIRONMENT in $backendProdEnv must be production/prod"
}

Assert-NotPlaceholder -Value $backend["SECRET_KEY"] -Key "SECRET_KEY" -FilePath $backendProdEnv -BlockedValues @("change-this-secret")
Assert-NotPlaceholder -Value $backend["ENCRYPTION_KEY"] -Key "ENCRYPTION_KEY" -FilePath $backendProdEnv -BlockedValues @("MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=")
Assert-NotPlaceholder -Value $backend["CORS_ORIGINS"] -Key "CORS_ORIGINS" -FilePath $backendProdEnv -BlockedValues @("https://app.example.com", "*")
Assert-NotPlaceholder -Value $backend["TRUSTED_HOSTS"] -Key "TRUSTED_HOSTS" -FilePath $backendProdEnv -BlockedValues @("api.example.com", "*")

if ($backend["METRICS_ENABLED"].ToLowerInvariant() -eq "true") {
    Assert-HasValue -Map $backend -Key "METRICS_TOKEN" -FilePath $backendProdEnv
    Assert-NotPlaceholder -Value $backend["METRICS_TOKEN"] -Key "METRICS_TOKEN" -FilePath $backendProdEnv -BlockedValues @("change-this-metrics-token", "replace-with-strong-metrics-token")
}

Assert-HasValue -Map $frontend -Key "NEXT_PUBLIC_API_BASE_URL" -FilePath $frontendProdEnv
Assert-NotPlaceholder -Value $frontend["NEXT_PUBLIC_API_BASE_URL"] -Key "NEXT_PUBLIC_API_BASE_URL" -FilePath $frontendProdEnv -BlockedValues @("https://api.example.com/api/v1")

Push-Location $root
try {
    docker compose -f docker-compose.yml -f docker-compose.prod.yml config -q
    if ($LASTEXITCODE -ne 0) {
        throw "docker compose production config validation failed"
    }
} finally {
    Pop-Location
}

Write-Output "release-candidate-check: PASS"

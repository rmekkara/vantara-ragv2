# One-command local start (Windows PowerShell): mock API :8000, backend :8100, frontend :5173.
# First run:  python -m venv .venv ; .\.venv\Scripts\pip install -r backend\requirements.txt ; cd frontend ; npm install
$root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path "$root\.env")) { Copy-Item "$root\.env.example" "$root\.env"; Write-Host "Created .env from .env.example - set MOCK_API_KEY / API_KEY" }
$py = "C:\vantara-venv\Scripts\python.exe"
if (-not (Test-Path $py)) { $py = "$root\.venv\Scripts\python.exe" }
if (-not (Test-Path $py)) { $py = "python" }
$envVars = @{}
Get-Content "$root\.env" | Where-Object { $_ -match '^\s*[^#].*=' } | ForEach-Object { $k, $v = $_ -split '=', 2; $envVars[$k.Trim()] = $v.Trim() }
$env:API_KEY = $envVars["API_KEY"]
New-Item -ItemType Directory -Force "$root\logs" | Out-Null
Start-Process -FilePath $py -ArgumentList "-m", "uvicorn", "main:app", "--port", "8000" -WorkingDirectory "$root\provided\mock_api" -WindowStyle Hidden -RedirectStandardOutput "$root\logs\mock_api.log" -RedirectStandardError "$root\logs\mock_api.err.log"
Start-Process -FilePath $py -ArgumentList "-m", "uvicorn", "app.main:app", "--port", "8100" -WorkingDirectory "$root\backend" -WindowStyle Hidden -RedirectStandardOutput "$root\logs\backend.log" -RedirectStandardError "$root\logs\backend.err.log"
Start-Process -FilePath "npm.cmd" -ArgumentList "run", "dev" -WorkingDirectory "$root\frontend" -WindowStyle Hidden -RedirectStandardOutput "$root\logs\frontend.log" -RedirectStandardError "$root\logs\frontend.err.log"
Write-Host "Starting... mock API http://localhost:8000/docs | backend http://localhost:8100/docs | app http://localhost:5173"
Write-Host "Health check: $py scripts\health_check.py   (logs in .\logs)"

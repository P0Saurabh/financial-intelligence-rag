# One-command launcher for the local FastAPI backend on Windows PowerShell.
# Open a second terminal and run:  cd frontend; npm run dev

$ErrorActionPreference = "Stop"
$env:PYTHONPATH = "backend;."
Write-Host "Starting Evidence-Verified Financial Intelligence RAG API at http://localhost:8000/docs ..."
Write-Host "In another terminal run:  cd frontend; npm run dev   (http://localhost:3000)"
.\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000

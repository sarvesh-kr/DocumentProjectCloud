# Document Forge Cloud Backend

## Local setup

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.lock
python -m playwright install chromium
```

## Run API

```powershell
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

## Run worker

```powershell
celery -A app.workers.celery_app.celery_app worker --loglevel=INFO
```

# Production Deployment and Accountability Checklist

## 1) Ownership and approvals

- Define service owner, on-call rotation, and escalation contacts.
- Require peer review and approval for every production deployment.
- Record deployment ticket/issue ID, approver, and rollback plan.

## 2) Secret and configuration management

- Do not use committed example values in production.
- Inject secrets through a secret manager or CI/CD protected variables.
- Rotate `SECRET_KEY`, DB credentials, API keys, and signing credentials on schedule.

## 3) Deployment controls

- Use production overlay:
  - `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build`
- Copy and customize:
  - `backend/.env.production.example -> backend/.env.production`
  - `frontend/.env.production.example -> frontend/.env.production`
- Keep `AUTO_CREATE_TABLES=false`; run migrations explicitly as a controlled step.

## 4) Observability and alerting

- Confirm Prometheus target health is `up` for `backend:8000/metrics`.
- Track and alert on:
  - API 5xx rate
  - p95 latency
  - queue depth and task failure rate
  - worker restarts and OOM events
  - DB connection saturation

## 5) Reliability and recovery

- Back up Postgres and test restore regularly.
- Set retention and disaster recovery objectives (RPO/RTO).
- Validate roll-forward and rollback procedure before each release window.

## 6) Auditability

- Preserve deployment history (who, what, when, why).
- Retain application logs and usage events with a defined retention policy.
- Correlate incidents with deployment IDs and request IDs.

## 7) Security operations

- Re-run dependency scans before release.
- Verify CORS and trusted hosts are production-specific values.
- Verify HTTPS at ingress and HSTS behavior.
- Review rate limits and abuse protection thresholds.

## 8) Release gate (go/no-go)

Release is **GO** only if all are true:

- Security scans are clean or have accepted, documented exceptions.
- Baseline load profile passes SLO thresholds.
- Monitoring and alerting are active.
- Backup restore test is successful.
- Rollback plan is approved and tested.

Run the automated gate locally before deployment:

```powershell
powershell -ExecutionPolicy Bypass -File infra/scripts/release-candidate-check.ps1
```

# RBAC matrix — every route x every role (expected vs actual)

Discovered from the live NestJS router (DiscoveryService), not hand-written: **85 routes**, 82 behind JwtAuthGuard + RolesGuard, 3 public (GET /api/health, POST /api/v1/auth/login, POST /api/v1/auth/refresh).

**Unauthorized attempts blocked: 262 of 262** (every request with no token expected 401; every role not listed on the route expected 403).

Cells show the HTTP status returned. "allowed" = role is permitted on that route; not exercised (calling it would run the real handler). Expected for every non-allowed cell: 403; for "no token": 401.

| Route | no token | employee | supervisor | asset_custodian | system_admin | management |
|---|---|---|---|---|---|---|
| POST /api/v1/auth/logout | 401 | allowed | allowed | allowed | allowed | allowed |
| GET /api/v1/auth/profile | 401 | allowed | allowed | allowed | allowed | allowed |
| GET /api/v1/audit | 401 | 403 | 403 | 403 | allowed | allowed |
| GET /api/v1/audit/user/00000000-0000-4000-8000-000000000000 | 401 | 403 | 403 | 403 | allowed | 403 |
| GET /api/v1/audit/record/00000000-0000-4000-8000-000000000000 | 401 | 403 | 403 | allowed | allowed | allowed |
| GET /api/v1/system-config | 401 | 403 | 403 | 403 | allowed | 403 |
| PATCH /api/v1/system-config | 401 | 403 | 403 | 403 | allowed | 403 |
| GET /api/v1/users | 401 | 403 | 403 | 403 | allowed | 403 |
| GET /api/v1/users/00000000-0000-4000-8000-000000000000 | 401 | 403 | 403 | 403 | allowed | 403 |
| POST /api/v1/users | 401 | 403 | 403 | 403 | allowed | 403 |
| PATCH /api/v1/users/me/availability | 401 | 403 | allowed | 403 | allowed | 403 |
| PATCH /api/v1/users/00000000-0000-4000-8000-000000000000 | 401 | 403 | 403 | 403 | allowed | 403 |
| PATCH /api/v1/users/00000000-0000-4000-8000-000000000000/role | 401 | 403 | 403 | 403 | allowed | 403 |
| PATCH /api/v1/users/00000000-0000-4000-8000-000000000000/reset-password | 401 | 403 | 403 | 403 | allowed | 403 |
| PATCH /api/v1/users/00000000-0000-4000-8000-000000000000/unlock | 401 | 403 | 403 | 403 | allowed | 403 |
| PATCH /api/v1/users/00000000-0000-4000-8000-000000000000/revoke-sessions | 401 | 403 | 403 | 403 | allowed | 403 |
| PATCH /api/v1/users/00000000-0000-4000-8000-000000000000/activate | 401 | 403 | 403 | 403 | allowed | 403 |
| PATCH /api/v1/users/00000000-0000-4000-8000-000000000000/deactivate | 401 | 403 | 403 | 403 | allowed | 403 |
| GET /api/v1/requisitions | 401 | allowed | allowed | allowed | allowed | allowed |
| GET /api/v1/requisitions/issued-supplies | 401 | 403 | 403 | allowed | 403 | 403 |
| GET /api/v1/requisitions/mine | 401 | allowed | allowed | allowed | allowed | allowed |
| GET /api/v1/requisitions/decided | 401 | 403 | allowed | 403 | allowed | 403 |
| GET /api/v1/requisitions/fulfilment-fallback | 401 | 403 | 403 | 403 | allowed | 403 |
| GET /api/v1/requisitions/stats | 401 | allowed | allowed | allowed | allowed | allowed |
| GET /api/v1/requisitions/replacement-review | 401 | 403 | 403 | allowed | allowed | allowed |
| GET /api/v1/requisitions/00000000-0000-4000-8000-000000000000 | 401 | allowed | allowed | allowed | allowed | allowed |
| GET /api/v1/requisitions/00000000-0000-4000-8000-000000000000/documents/00000000-0000-4000-8000-000000000000 | 401 | allowed | allowed | allowed | allowed | allowed |
| POST /api/v1/requisitions/00000000-0000-4000-8000-000000000000/print | 401 | allowed | allowed | allowed | allowed | allowed |
| GET /api/v1/requisitions/00000000-0000-4000-8000-000000000000/prints | 401 | allowed | allowed | allowed | allowed | allowed |
| POST /api/v1/requisitions | 401 | allowed | allowed | allowed | 403 | 403 |
| POST /api/v1/requisitions/00000000-0000-4000-8000-000000000000/approve | 401 | 403 | allowed | 403 | allowed | 403 |
| POST /api/v1/requisitions/00000000-0000-4000-8000-000000000000/reject | 401 | 403 | allowed | 403 | allowed | 403 |
| POST /api/v1/requisitions/00000000-0000-4000-8000-000000000000/hold | 401 | 403 | 403 | allowed | allowed | 403 |
| POST /api/v1/requisitions/00000000-0000-4000-8000-000000000000/fulfill | 401 | 403 | 403 | allowed | allowed | 403 |
| GET /api/v1/notifications | 401 | allowed | allowed | allowed | allowed | allowed |
| PATCH /api/v1/notifications/00000000-0000-4000-8000-000000000000/read | 401 | allowed | allowed | allowed | allowed | allowed |
| PATCH /api/v1/notifications/read-all | 401 | allowed | allowed | allowed | allowed | allowed |
| GET /api/v1/assets | 401 | 403 | 403 | allowed | allowed | allowed |
| GET /api/v1/assets/catalogue | 401 | allowed | allowed | allowed | 403 | 403 |
| GET /api/v1/assets/catalogue/items | 401 | allowed | allowed | allowed | 403 | 403 |
| GET /api/v1/assets/stats | 401 | 403 | 403 | allowed | allowed | allowed |
| GET /api/v1/assets/00000000-0000-4000-8000-000000000000/photo | 401 | 403 | 403 | allowed | allowed | allowed |
| POST /api/v1/assets/00000000-0000-4000-8000-000000000000/photo | 401 | 403 | 403 | allowed | 403 | 403 |
| DELETE /api/v1/assets/00000000-0000-4000-8000-000000000000/photo | 401 | 403 | 403 | allowed | 403 | 403 |
| GET /api/v1/assets/mine | 401 | allowed | allowed | allowed | allowed | allowed |
| GET /api/v1/assets/tag-lookup | 401 | 403 | 403 | allowed | allowed | allowed |
| GET /api/v1/assets/00000000-0000-4000-8000-000000000000 | 401 | 403 | 403 | allowed | allowed | allowed |
| POST /api/v1/assets | 401 | 403 | 403 | allowed | 403 | 403 |
| PATCH /api/v1/assets/00000000-0000-4000-8000-000000000000 | 401 | 403 | 403 | allowed | 403 | 403 |
| PATCH /api/v1/assets/00000000-0000-4000-8000-000000000000/lifecycle | 401 | 403 | 403 | allowed | 403 | 403 |
| POST /api/v1/assets/00000000-0000-4000-8000-000000000000/qr | 401 | 403 | 403 | allowed | 403 | 403 |
| GET /api/v1/repairs | 401 | 403 | 403 | allowed | allowed | allowed |
| GET /api/v1/repairs/asset/00000000-0000-4000-8000-000000000000 | 401 | 403 | 403 | allowed | allowed | allowed |
| GET /api/v1/repairs/00000000-0000-4000-8000-000000000000 | 401 | 403 | 403 | allowed | allowed | allowed |
| POST /api/v1/repairs/00000000-0000-4000-8000-000000000000/print | 401 | allowed | allowed | allowed | allowed | allowed |
| GET /api/v1/repairs/00000000-0000-4000-8000-000000000000/prints | 401 | allowed | allowed | allowed | allowed | allowed |
| GET /api/v1/repairs/00000000-0000-4000-8000-000000000000/prints/00000000-0000-4000-8000-000000000000 | 401 | allowed | allowed | allowed | allowed | allowed |
| PATCH /api/v1/repairs/00000000-0000-4000-8000-000000000000 | 401 | 403 | 403 | allowed | allowed | 403 |
| POST /api/v1/repairs/00000000-0000-4000-8000-000000000000/loaner | 401 | 403 | 403 | allowed | allowed | 403 |
| POST /api/v1/repairs/00000000-0000-4000-8000-000000000000/complete | 401 | 403 | 403 | allowed | allowed | 403 |
| GET /api/v1/reports | 401 | 403 | 403 | allowed | allowed | allowed |
| GET /api/v1/reports/forms | 401 | 403 | 403 | allowed | allowed | allowed |
| GET /api/v1/reports/kpi | 401 | 403 | 403 | 403 | allowed | allowed |
| POST /api/v1/reports/generate | 401 | 403 | 403 | allowed | allowed | allowed |
| GET /api/v1/reports/forms/00000000-0000-4000-8000-000000000000/download | 401 | 403 | 403 | allowed | allowed | allowed |
| POST /api/v1/reports/forms/generate | 401 | 403 | 403 | allowed | allowed | 403 |
| POST /api/v1/notifications/run-checks | 401 | 403 | 403 | 403 | allowed | 403 |
| GET /api/v1/notifications/watcher-status | 401 | 403 | 403 | 403 | allowed | 403 |
| GET /api/v1/admin/dashboard-stats | 401 | 403 | 403 | 403 | allowed | 403 |
| POST /api/v1/asset-requests | 401 | allowed | allowed | allowed | allowed | allowed |
| GET /api/v1/asset-requests/mine | 401 | allowed | allowed | allowed | allowed | allowed |
| GET /api/v1/asset-requests | 401 | 403 | 403 | allowed | allowed | allowed |
| GET /api/v1/asset-requests/00000000-0000-4000-8000-000000000000 | 401 | allowed | allowed | allowed | allowed | allowed |
| GET /api/v1/asset-requests/00000000-0000-4000-8000-000000000000/attachments/00000000-0000-4000-8000-000000000000 | 401 | allowed | allowed | allowed | allowed | allowed |
| PATCH /api/v1/asset-requests/00000000-0000-4000-8000-000000000000/approve | 401 | 403 | 403 | allowed | allowed | 403 |
| PATCH /api/v1/asset-requests/00000000-0000-4000-8000-000000000000/reject | 401 | 403 | 403 | allowed | allowed | 403 |
| PATCH /api/v1/asset-requests/00000000-0000-4000-8000-000000000000/complete | 401 | 403 | 403 | allowed | allowed | 403 |
| GET /api/v1/asset-requests/00000000-0000-4000-8000-000000000000/documents/00000000-0000-4000-8000-000000000000 | 401 | allowed | allowed | allowed | allowed | allowed |
| POST /api/v1/asset-requests/00000000-0000-4000-8000-000000000000/print | 401 | allowed | allowed | allowed | allowed | allowed |
| GET /api/v1/asset-requests/00000000-0000-4000-8000-000000000000/prints | 401 | allowed | allowed | allowed | allowed | allowed |
| POST /api/v1/asset-requests/00000000-0000-4000-8000-000000000000/documents | 401 | 403 | 403 | allowed | allowed | 403 |
| PATCH /api/v1/asset-requests/00000000-0000-4000-8000-000000000000/cancel | 401 | allowed | allowed | allowed | allowed | allowed |

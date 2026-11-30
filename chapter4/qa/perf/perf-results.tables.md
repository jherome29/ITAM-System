## Per run (login excluded: it happens once per user)

| Run | Peak users | Samples | Avg (s) | p90 (s) | p95 (s) | Max (s) | Error % | Throughput (req/s) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| load | 50 | 20707 | 0.09 | 0.32 | 0.71 | 2.43 | 0.00 | 23.1 |
| soak | 26 | 45142 | 0.06 | 0.04 | 0.34 | 6.15 | 0.06 | 12.6 |
| stress_025 | 26 | 3469 | 0.05 | 0.04 | 0.29 | 1.98 | 0.00 | 11.7 |
| stress_050 | 50 | 6506 | 0.08 | 0.13 | 0.59 | 2.70 | 0.00 | 21.9 |
| stress_100 | 100 | 12182 | 0.20 | 0.79 | 1.00 | 2.90 | 0.00 | 41.0 |
| stress_150 | 150 | 15826 | 0.55 | 1.66 | 2.21 | 6.27 | 0.00 | 53.0 |
| stress_200 | 200 | 16574 | 1.22 | 3.19 | 4.17 | 10.51 | 0.00 | 55.7 |
| stress_300 | 300 | 16142 | 2.98 | 6.59 | 8.64 | 17.15 | 0.00 | 53.9 |
| stress_400 | 400 | 15197 | 4.99 | 10.91 | 14.04 | 23.71 | 0.00 | 50.8 |

## load: per step (label)

| Step | Samples | Avg (s) | p90 (s) | Max (s) | Error % |
|---|---:|---:|---:|---:|---:|
| 00 login | 50 | 0.31 | 0.33 | 1.26 | 0.00 |
| A1 admin dashboard | 416 | 0.10 | 0.17 | 2.22 | 0.00 |
| A2 audit log | 415 | 0.08 | 0.27 | 1.40 | 0.00 |
| C1 inventory dashboard | 1181 | 0.06 | 0.07 | 1.73 | 0.00 |
| C2 QR lookup | 1176 | 0.07 | 0.14 | 1.17 | 0.00 |
| E1 catalogue | 4851 | 0.07 | 0.27 | 1.24 | 0.00 |
| E2 submit requisition | 4841 | 0.10 | 0.32 | 2.30 | 0.00 |
| E3 requisition status | 4830 | 0.09 | 0.29 | 2.12 | 0.00 |
| M1 requisition stats | 395 | 0.07 | 0.29 | 1.23 | 0.00 |
| M2 audit log | 393 | 0.07 | 0.21 | 1.57 | 0.00 |
| R1 report asset master list (PDF) | 117 | 1.11 | 1.74 | 2.27 | 0.00 |
| R2 report requisition history (Excel) | 39 | 0.66 | 1.86 | 2.43 | 0.00 |
| S1 pending approvals | 1241 | 0.08 | 0.24 | 1.90 | 0.00 |
| S2 approve requisition | 812 | 0.16 | 0.47 | 2.31 | 0.00 |

## soak: per step (label)

| Step | Samples | Avg (s) | p90 (s) | Max (s) | Error % |
|---|---:|---:|---:|---:|---:|
| 00 login | 26 | 0.28 | 0.31 | 0.35 | 0.00 |
| A1 admin dashboard | 876 | 0.08 | 0.05 | 4.37 | 0.11 |
| A2 audit log | 875 | 0.04 | 0.02 | 1.42 | 0.00 |
| C1 inventory dashboard | 2446 | 0.03 | 0.01 | 4.26 | 0.00 |
| C2 QR lookup | 2444 | 0.03 | 0.01 | 3.84 | 0.08 |
| E1 catalogue | 10446 | 0.04 | 0.01 | 4.33 | 0.06 |
| E2 submit requisition | 10439 | 0.07 | 0.04 | 6.15 | 0.08 |
| E3 requisition status | 10426 | 0.05 | 0.01 | 5.03 | 0.06 |
| M1 requisition stats | 825 | 0.05 | 0.01 | 4.62 | 0.24 |
| M2 audit log | 824 | 0.05 | 0.02 | 1.08 | 0.00 |
| R1 report asset master list (PDF) | 244 | 1.03 | 1.12 | 6.01 | 0.00 |
| R2 report requisition history (Excel) | 82 | 0.52 | 0.78 | 2.73 | 0.00 |
| S1 pending approvals | 4367 | 0.04 | 0.01 | 5.37 | 0.07 |
| S2 approve requisition | 848 | 0.11 | 0.08 | 4.72 | 0.00 |

## Soak drift (first 10 min vs last 10 min)

| Window | Samples | Avg (s) | p90 (s) | Error % |
|---|---:|---:|---:|---:|
| first 10 min | 7314 | 0.04 | 0.03 | 0.00 |
| last 10 min | 7584 | 0.05 | 0.04 | 0.00 |
| change | | 19.5% | 39.3% | |

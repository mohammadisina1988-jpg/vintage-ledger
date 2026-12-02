# VintageLedger

**A correction journal for Census estimates of the same population year.**

[![GenVM checks](https://github.com/mohammadisina1988-jpg/vintage-ledger/actions/workflows/checks.yml/badge.svg)](https://github.com/mohammadisina1988-jpg/vintage-ledger/actions/workflows/checks.yml)
[Contract](contracts/vintage_ledger.py) · [StudioNet](https://explorer-studio.genlayer.com/address/0xEde6D43725ffD90De3b8474A41489EF74157DfED) · [Proof](proofs/studionet.json) · [Submission](SUBMISSION.md)

An estimate of the July 1 population of a state can change when the Census Bureau publishes a new vintage. VintageLedger records those revisions as signed adjustments against the previous accepted estimates for a fixed cohort. A downstream planning system can apply the corrections in order and reconcile its current totals without comparing releases manually. [Census Population Estimates Program](https://www.census.gov/data/tables/time-series/demo/popest/2020s-state-total.html)

## How a posting works

```mermaid
flowchart LR
  R[Next official Census vintage] --> L[Leader fetches release CSV]
  R --> V[Validators independently fetch release CSV]
  P[Prior cohort postings] --> L
  P --> V
  L --> C{Exact postings match?}
  V --> C
  C -->|Yes| J[Append correction and advance ledger]
```

The leader and every validator fetch the official file inside the nondeterministic block. Each locates the `SUMLEV`, `STATE`, and target-year `POPESTIMATE` columns, verifies exactly one valid state-level estimate per cohort member, and computes each posting in the configured order. Exact equivalence covers the complete report, including before and after values. Two responses with the same cohort total can produce different state corrections and will fail equivalence. [Census file layout](https://www2.census.gov/programs-surveys/popest/technical-documentation/file-layouts/2020-2024/NST-EST2024-ALLDATA.pdf) · [GenLayer equivalence](https://docs.genlayer.com/developers/intelligent-contracts/equivalence-principle)

Every posting uses `delta = after − before`. The sum of upward adjustments less the magnitude of downward adjustments equals the change in the cohort total. The opening posting books the first available estimates from zero. Later postings express revised estimates for the original target year.

| Method | Behavior |
| --- | --- |
| Constructor `estimate_year, states` | Fix a year from 2020 through 2024 and two to twelve distinct two-character state or DC codes. |
| `post(vintage)` | Permissionlessly append the next supported vintage. The sequence begins at the later of 2023 and the estimate year, and ends at 2025. |
| `get_posting(vintage)` | Read a historical posting or `null`. |
| `ledger()` | Read the cohort, target year, latest report, and next vintage. |

## Example

The demonstration fixes the July 1, 2022 population across California, Nevada, New York, and Texas. Nevada was revised down by 1,305 in Vintage 2024 and up by 1,556 in Vintage 2025. In the latter release, upward revisions across the cohort totaled 15,348, while downward revisions totaled 17,067.

| Census vintage | Cohort total | Upward postings | Downward postings | Net |
| --- | ---: | ---: | ---: | ---: |
| 2023 opening | 91,921,085 | 91,921,085 | 0 | 91,921,085 |
| 2024 revision | 92,135,765 | 215,985 | 1,305 | +214,680 |
| 2025 revision | 92,134,046 | 15,348 | 17,067 | −1,719 |

## StudioNet proof

| Finalized transaction | Observed result | Agree votes |
| --- | --- | --- |
| [Deploy](https://explorer-studio.genlayer.com/tx/0x854db2a949b2e5603c175669ea187a71d5824794ac9a01e794fbe3db384e8b8c) | Configured the 2022 estimate year and four-state cohort. | 3 / 5 |
| [Book Vintage 2023](https://explorer-studio.genlayer.com/tx/0x458c66ed0fea21443da87449e909a899ed4cc83bd4a59fc157b6856ed5154af1) | Recorded the opening cohort total of 91,921,085. | 3 / 5 |
| [Post Vintage 2024](https://explorer-studio.genlayer.com/tx/0x4f461e48d07ed8284accf1c1dd54290688e8bbfe9ff456220e6d6bbb654e9a64) | Revised the cohort by +214,680. | 3 / 5 |
| [Post Vintage 2025](https://explorer-studio.genlayer.com/tx/0x4517d3807f41f5fc044a7bddc24d4247924e1943c3d5eb68da40cfe6fdd93f3a) | Revised the cohort by −1,719. | 3 / 5 |

The read-only verifier independently fetches the three source CSVs and compares the recomputed postings with the finalized receipts and contract state. [Hosted proof run](https://github.com/mohammadisina1988-jpg/vintage-ledger/actions/runs/46833412005)

```sh
npm ci
npm run verify
```

## Checks

```sh
python -m pip install -r requirements-dev.txt
genvm-lint download --version v0.2.16
genvm-lint check contracts/vintage_ledger.py
python -m pytest tests/direct -q
```

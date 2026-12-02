# VintageLedger

**Category** · Intelligent Contracts

VintageLedger is an onchain correction journal for historical population estimates. A deployment fixes a July 1 estimate year and a set of states. Anyone can fetch and post the next official Census vintage through the contract. Each posting updates the cohort ledger with signed state-level changes and separately accounts for upward and downward corrections.

The leader and validators independently fetch Census release files and parse the actual estimates inside GenVM's nondeterministic block. They compare all state-level before and after values, every signed correction, and the aggregate totals exactly. Agreement on the overall total alone is insufficient. Missing rows, duplicates, invalid counts, and attempts to skip or replay a vintage leave the ledger unchanged.

The demo follows the same 2022 population estimate through three official vintages. The 2025 posting accounts for 15,348 upward and 17,067 downward revisions, producing a net change of −1,719. The direct tests include offsetting corrections with zero net change and validator disagreement between two sources that produce the same total.

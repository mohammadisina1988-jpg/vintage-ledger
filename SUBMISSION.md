# VintageLedger

**Category** · Intelligent Contracts

VintageLedger is an onchain correction journal for historical population estimates. A deployment fixes a July 1 estimate year and a set of states. Anyone can fetch and post the next official Census vintage through the contract. Each posting updates the cohort ledger with signed state-level changes and separately accounts for upward and downward corrections.

The leader and validators independently fetch Census release files and parse the actual estimates inside GenVM's nondeterministic block. They compare all state-level before and after values, every signed correction, and the aggregate totals exactly. Agreement on the overall total alone is insufficient. Missing rows, duplicates, invalid counts, and attempts to skip or replay a vintage leave the ledger unchanged.

The demo follows the same 2022 population estimate through three official vintages. The 2025 posting accounts for 15,348 upward and 17,067 downward revisions, producing a net change of −1,719. The direct tests include offsetting corrections with zero net change and validator disagreement between two sources that produce the same total.

## Live evidence

- [GitHub repository](https://github.com/mohammadisina1988-jpg/vintage-ledger)
- [StudioNet contract](https://explorer-studio.genlayer.com/address/0xEde6D43725ffD90De3b8474A41489EF74157DfED)
- [Finalized deployment](https://explorer-studio.genlayer.com/tx/0x854db2a949b2e5603c175669ea187a71d5824794ac9a01e794fbe3db384e8b8c)
- [Finalized Vintage 2023 opening](https://explorer-studio.genlayer.com/tx/0x458c66ed0fea21443da87449e909a899ed4cc83bd4a59fc157b6856ed5154af1)
- [Finalized Vintage 2024 correction](https://explorer-studio.genlayer.com/tx/0x4f461e48d07ed8284accf1c1dd54290688e8bbfe9ff456220e6d6bbb654e9a64)
- [Finalized Vintage 2025 correction](https://explorer-studio.genlayer.com/tx/0x4517d3807f41f5fc044a7bddc24d4247924e1943c3d5eb68da40cfe6fdd93f3a)
- [Replayable proof](https://github.com/mohammadisina1988-jpg/vintage-ledger/blob/main/proofs/studionet.json)
- [Passing GenVM checks](https://github.com/mohammadisina1988-jpg/vintage-ledger/actions/runs/46833116983)

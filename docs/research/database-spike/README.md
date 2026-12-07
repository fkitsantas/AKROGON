# Database spike (throwaway)

Evidence for [database-strategy.md](../../database-strategy.md). Not product code; do not import it.

- `model.ts`: three entities. `MODEL=2` adds a field, to generate a second migration.
- `gen.ts`: generates a migration. `migrations/` holds what it produced.
- `live.ts`: the checks. `run.sh` and `lib.sh` drive it against throwaway containers named `akrogon-research-*`.
- `typecheck.ts`, `typecheck-model.ts`: the strict type check. It uses the same entities without the `MODEL=2` switch, because that conditional field confuses the inferred types and makes `findOne(Office, 'id')` fail to compile in `model.ts`.
- `results.txt`: the first run on each server, plus totals for all 25 runs.

Run on 7 December 2026 with Node 26.14.0 and MikroORM 7.2.13.

Known difference from the planned schema: the check constraint here does not tie `active_key` to the office id. See [office-and-handover-model.md](../../office-and-handover-model.md) for the intended rule.

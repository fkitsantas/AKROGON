## What and why

<!-- A few plain sentences. Link the issue if there is one. -->

## How it was checked

<!-- Commands you ran and their real results. -->

## Checklist

- [ ] Targets the `Development` branch
- [ ] Commits are signed off (`git commit -s`)
- [ ] `npm run typecheck` and `npm test` were run, and results are above
- [ ] No real member data, secrets or tokens in code, tests, logs or this description
- [ ] Still works within cPanel limits: no root, Docker, Redis, permanent worker or native binaries
- [ ] Database changes: entity, both migration sets and snapshots are committed together, and the SQL was read
- [ ] Every service function checks permission itself, and a change and its audit entry share one transaction
- [ ] Documentation updated where the fact lives; roadmap changed in `docs/development-roadmap.md` if needed
- [ ] Planned features are not described as implemented

# wt

One worktree per chat, without the hand-typed git steps. Ideas from Worktrunk (github.com/max-sixty/worktrunk).

## start
```
bash ~/.cache/toolbox/wt/wt.sh start ~/projects/personal/Mordecai my-feature
```
- Fetches origin, creates branch `my-feature` from fresh `origin/<default>` at `<repo>-my-feature` next to the main checkout.
- Copies gitignored files listed in `<repo>/.worktreeinclude` (one path per line, e.g. `.env`).
- Runs `npm ci` wherever a package-lock.json sits (up to 3 levels deep). Skip with `--no-install`.
- Prints the path and the branch's dev port.

## ship (run inside the worktree)
```
bash ~/.cache/toolbox/wt/wt.sh ship -m "Fix sidebar overflow"
```
- Commits everything if dirty (needs `-m`; no Claude attribution lines), rebases on origin/default, pushes `HEAD:<default>` (retries 3x if someone shipped first).
- Rebase conflict: stops and lists files. Resolve (WORKLOG.md: keep both sides), `git add`, `git rebase --continue`, run ship again.
- After confirming the commit is on origin, removes the worktree, local branch and remote branch. `--keep` skips cleanup. Never removes anything if the push isn't verified.
- cd out of the deleted folder afterwards. Deploying is separate (Mordecai: hub-state then hub-deploy).

## port
```
bash ~/.cache/toolbox/wt/wt.sh port [branch]   # 20000-29999, stable per branch
```
Use for dev servers so parallel chats don't collide: `npx vite --port $(bash ~/.cache/toolbox/wt/wt.sh port)`.

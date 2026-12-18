# hub-state

Shows the Mordecai hub's running version, each node's version and online state, and which chats are mid-turn. Run it before a deploy (tell the user about mid-turn chats) and after (to confirm the version).

## Setup

Write the files from `get_tool` into `~/.cache/toolbox/hub-state/`. Runs on the Personal node: needs the `ssh hub` alias (deploy user with `sudo hub-mint`), curl and Python 3.

## Run

```sh
sh ~/.cache/toolbox/hub-state/hub-state.sh         # mid-turn chats only
sh ~/.cache/toolbox/hub-state/hub-state.sh --all   # every chat with its status
```

## Example output

```
hub version: a3ce460
1 mid-turn of 52 chats
  running   Personal   Toolbox for reusable agent scripts and tools
node personal: online a3ce460
```

Your own chat shows as running while you call it.

# Mordecai hub in Docker

One machine: the hub runs in Docker, the node runs on the host (it drives Claude,
terminals and your files, so it stays outside the container).

## 1. Start the hub

```sh
cd deploy/docker
cp .env.example .env          # set HUB_PASSWORD and HUB_PUBLIC_URL
docker compose up -d --build
docker compose logs hub       # copy the "curl ... install.sh" line
```

Open `HUB_PUBLIC_URL` in a browser and log in with `HUB_PASSWORD`.

## 2. Install the node on the host

Install and log in to Claude Code on the host first (`claude` must work), then run
the line from the logs:

```sh
curl -fsSL http://THIS-MACHINE:7777/install.sh | sh -s -- --id main --token <token>
```

It downloads the node from the hub and runs it as a user service. Then create a
project in Settings pointing at that node.

## 3. Optional add-ons

- **Voice notes:** set `WHISPER_URL=http://whisper:8080/inference` in `.env`, then
  `docker compose --profile voice up -d`. Or turn it on later in Settings > Voice notes.
- **Jeff** (sorts new chats): put `jeff-q8.gguf` in `deploy/docker/models/`, set
  `JEFF_URL=http://jeff:8095`, `docker compose --profile jeff up -d`. Runs on CPU.
  Or point Settings > Jeff at it later.

`.env` is read only on the first start. After that, use the Settings tabs.

## Updating

```sh
git pull && docker compose up -d --build
```

Nodes update themselves from the hub's new manifest.

## Backup

All state is in the `mordecai_hub-data` volume (`hub.toml` + the SQLite DB):

```sh
docker run --rm -v mordecai_hub-data:/d -v "$PWD":/b debian tar czf /b/hub-backup.tgz -C /d .
```

Not included: the Scout shared browser and SearXNG (see `deploy/hub/`).

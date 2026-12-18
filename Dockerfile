# Mordecai hub in one image: web UI embedded, node binaries served from /dl/ so nodes can
# install from the hub. The node itself runs on the host, not in Docker.
# Build: docker build -t mordecai-hub .   (or use deploy/docker/docker-compose.yml)

FROM node:20-bookworm-slim AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM golang:1.27-bookworm AS go
ARG VERSION=docker
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
COPY --from=web /src/web/dist ./web/dist
ENV CGO_ENABLED=0
RUN set -eu; \
    flags="-s -w -X main.version=${VERSION}"; \
    mkdir -p /out/downloads; \
    go build -trimpath -tags webassets -ldflags="$flags" -o /out/switchboard-hub ./cmd/hub; \
    for t in linux/amd64 linux/arm64 darwin/amd64 darwin/arm64; do \
      GOOS=${t%/*} GOARCH=${t#*/} go build -trimpath -ldflags="$flags" \
        -o /out/downloads/switchboard-node-${t%/*}-${t#*/} ./cmd/node; \
    done

FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl openssl tzdata \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --home /data --shell /usr/sbin/nologin switchboard \
 && mkdir -p /data && chown switchboard:switchboard /data
COPY --from=go /out/switchboard-hub /opt/switchboard/switchboard-hub
COPY --from=go /out/downloads /opt/switchboard/downloads
COPY deploy/docker/entrypoint.sh /opt/switchboard/entrypoint.sh
USER switchboard
WORKDIR /data
VOLUME /data
EXPOSE 7777
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD curl -fsS http://127.0.0.1:7777/dl/manifest.json >/dev/null || exit 1
ENTRYPOINT ["/opt/switchboard/entrypoint.sh"]

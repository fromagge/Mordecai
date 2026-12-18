WEB_TAGS = $(if $(wildcard web/dist/index.html),-tags webassets,)
# Evaluate once: every binary of one build must carry the same version.
VERSION := $(or $(VERSION),$(shell git describe --always --dirty))
GOFLAGS_BUILD := -trimpath -ldflags='-s -w -X main.version=$(VERSION)'
.PHONY: build test dist web fmt fmt-check lint skills check-skills
# The hub embeds web/dist, so the web build must come first.
build: web
	mkdir -p bin
	CGO_ENABLED=0 go build $(WEB_TAGS) $(GOFLAGS_BUILD) -o bin/hub ./cmd/hub
	CGO_ENABLED=0 go build $(GOFLAGS_BUILD) -o bin/node ./cmd/node
# Go files are wrapped at 100 columns with golines (gofmt as the base
# formatter); the web and e2e sources use Prettier (web/.prettierrc).
# Install golines: go install github.com/segmentio/golines@latest
GO_SRC = $(shell find cmd internal config -name '*.go') distribution.go $(wildcard web/*.go)
GOLINES = golines --max-len=100 --shorten-comments --base-formatter=gofmt
fmt:
	$(GOLINES) -w $(GO_SRC)
	npm --prefix web run format
fmt-check:
	@out=$$($(GOLINES) -l $(GO_SRC)); \
	if [ -n "$$out" ]; then echo "Go files need 'make fmt':"; echo "$$out"; exit 1; fi
	npm --prefix web run format:check
test: fmt-check lint
	go vet ./...
	go test ./...
	$(MAKE) check-skills
lint:
	npm --prefix web run lint
web:
	npm --prefix web ci --no-audit --no-fund
	npm --prefix web run build
dist: web
	mkdir -p dist
	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build $(WEB_TAGS) $(GOFLAGS_BUILD) -o dist/switchboard-hub-linux-amd64 ./cmd/hub
	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build $(GOFLAGS_BUILD) -o dist/switchboard-node-linux-amd64 ./cmd/node
	CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build $(GOFLAGS_BUILD) -o dist/switchboard-node-linux-arm64 ./cmd/node
	CGO_ENABLED=0 GOOS=darwin GOARCH=amd64 go build $(GOFLAGS_BUILD) -o dist/switchboard-node-darwin-amd64 ./cmd/node
	CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 go build $(GOFLAGS_BUILD) -o dist/switchboard-node-darwin-arm64 ./cmd/node

	# Distribution files are served by the hub.
	mkdir -p dist/downloads
	cp dist/switchboard-node-* dist/downloads/
	$(MAKE) skills

# The skills bundle (skills/ + agents/, minus skills/_upstream) as one reproducible zip.
skills:
	go run ./cmd/skillzip -root . -o dist/downloads/skills.zip

# Two builds of the bundle must give the same sha256.
check-skills:
	@a=$$(go run ./cmd/skillzip -root . -o dist/skills-check-a.zip | cut -d' ' -f1); \
	b=$$(go run ./cmd/skillzip -root . -o dist/skills-check-b.zip | cut -d' ' -f1); \
	rm -f dist/skills-check-a.zip dist/skills-check-b.zip; \
	if [ "$$a" != "$$b" ]; then echo "skills.zip is not reproducible"; exit 1; fi; echo "reproducible: $$a"

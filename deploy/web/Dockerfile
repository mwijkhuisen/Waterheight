# Web image: Caddy with the Caddyfile and the static apps/web build baked in
# (A§3, A§11.1; issue #16 P1b). Bases pinned by digest. Build context: the
# repository root, through the allowlist in /.dockerignore.
# #252 (R-095, owner 2026-11-06): Caddy is built from its release module, the
# #131 fallback, not taken as the image's own binary, because every Caddy release
# up to 2.11.9 requires golang.org/x/net v0.60.0 and GO-2026-6860 is fixed only
# in v0.62.0. The Go tarball is sha256-pinned, the module is checked against its
# pinned go.sum hash, and every module download against the Go checksum database.
# GO_FIXES are the fixed versions (each at least 7 days old), none below the
# version Caddy 2.11.9 itself requires (otel/sdk v1.46.0 is Caddy's own), so the
# one list upgrades all four builds and never downgrades Caddy (a downgraded
# otel/sdk breaks its build). Back to the image's binary once a Caddy release
# clears Grype. The Go stage from ARG GO_VERSION to ARG GO_FIXES is the same text
# as in deploy/server/Dockerfile and deploy/backup/Dockerfile
# (test/check-bom.test.ts).
FROM node:26.13.0-trixie-slim@sha256:5adad64f9a1fca2d51972caa65983634c8a774eb300d72b20f7f2a0f60368072 AS go
ARG GO_VERSION=1.27.2
ADD --checksum=sha256:ecbadb99091a3f46e31f5f934b068b1864eafa7995211b39eaddf76996045fe5 \
  https://dl.google.com/go/go${GO_VERSION}.linux-amd64.tar.gz \
  /tmp/go.tar.gz
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && tar -C /usr/local -xzf /tmp/go.tar.gz \
  && mkdir -p /gosrc /gobin
# Only the Go module proxy, every download checked against the checksum database,
# whatever the base image or a later layer sets; no toolchain download, no cgo.
ENV PATH=/usr/local/go/bin:$PATH GOTOOLCHAIN=local CGO_ENABLED=0 GOFLAGS= \
  GOPROXY=https://proxy.golang.org GOSUMDB=sum.golang.org GOPRIVATE= GONOPROXY= GONOSUMDB= GOINSECURE=
ARG GO_FIXES="golang.org/x/net@v0.62.0 golang.org/x/crypto@v0.58.0 golang.org/x/text@v0.43.0 google.golang.org/grpc@v1.83.2 go.opentelemetry.io/otel/sdk@v1.46.0 github.com/klauspost/compress@v1.20.2 github.com/go-jose/go-jose/v4@v4.1.6 github.com/andybalholm/brotli@v1.2.7"
# Built as the upstream release is (.goreleaser.yml): cmd/caddy/main.go in a main module `caddy` that requires the
# release module, and the release flags (-trimpath, -s -w and the tags nobadger, nomysql and nopgx). So the build info
# names github.com/caddyserver/caddy/v2 v2.11.9 with its go.sum hash (the last line checks it): `caddy version` prints
# it, and Syft and Grype match Caddy's own advisories by it. Built inside its own module, Caddy is (devel) to both.
# The main module takes Caddy's own `go 1.26.0` line (go mod init would write the toolchain's 1.27.2), so the edge
# binary keeps the GODEBUG defaults of the release; neither go mod tidy nor GO_FIXES raises it (review SR-2).
ARG CADDY_VERSION=2.11.9
RUN m=github.com/caddyserver/caddy/v2@v${CADDY_VERSION} \
  && go mod download -json "$m" | grep -F '"Sum": "h1:bhZtcRKQOq0fuLvEgCdPYvUxXyGn9kzjG4lh2332DTE="' \
  && mkdir /gosrc/caddy && cd /gosrc/caddy \
  && cp "$(go env GOMODCACHE)/$m/cmd/caddy/main.go" . \
  && go mod init caddy && go mod edit -go=1.26.0 -require="$m" && go mod tidy \
  && go get ${GO_FIXES} \
  && go build -trimpath -tags nobadger,nomysql,nopgx -ldflags '-s -w' -o /gobin/caddy . \
  && go version -m /gobin/caddy \
    | grep -E "^\s+dep\s+github.com/caddyserver/caddy/v2\s+v${CADDY_VERSION}\s+h1:bhZtcRKQOq0fuLvEgCdPYvUxXyGn9kzjG4lh2332DTE=$"

FROM node:26.13.0-trixie-slim@sha256:5adad64f9a1fca2d51972caa65983634c8a774eb300d72b20f7f2a0f60368072 AS build
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY . .
RUN scripts/install-pnpm.sh /opt/pnpm
ENV PATH=/opt/pnpm/bin:$PATH
RUN pnpm install --frozen-lockfile && pnpm -F web build

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
# The image's own binary carries a cap_net_bind_service file capability, and the kernel refuses to exec such a binary
# under cap_drop: ALL (caddy-docker#396). The build above replaces it (#252) and, freshly built, carries none. Caddy
# runs as uid 65533 with no capability and binds 80/443 through the container's net.ipv4.ip_unprivileged_port_start.
COPY --from=go /gobin/caddy /usr/bin/caddy
# #131 (R-095, owner 2026-10-16): the base carries Alpine's zlib 1.3.2 (CVE-2026-85091; r1 on the Alpine 3.24 base), so a fixed version
# is pinned (BOM row): 1.4-r0 (also fixes CVE-2026-4738) since 2026-11-06, the day Alpine replaced 1.3.2-r1, on the
# owner's release-age override. Alpine keeps only a branch's newest revision: once the pinned one is replaced the build
# fails, and the pin moves, or goes when the caddy image carries the fix. Caddy is a static Go binary and does not link
# zlib (apk and busybox do), so this clears the image's finding, not a path into Caddy.
# Owner 2026-10-26: the base's curl 8.22.0-r0 (CVE-2026-92392, High) goes, and with it libcurl and the libraries only
# it links (brotli-libs, c-ares, libidn2, libpsl, libunistring, nghttp2-libs, zstd-libs). Nothing here runs curl: the
# healthchecks and the e2e checks use busybox wget. This also retires #221's brotli-libs pin.
# #252 pinned musl and musl-utils 1.2.5-r24 (CVE-2026-107891) like zlib; the pin went with Caddy 2.11.9, whose
# Alpine 3.24.4 base carries musl 1.2.6-r3 (built 2026-10-21 with r24, the newest in v3.24/main).
# The 2.11.9 base carries libcrypto3 and libssl3 3.5.9-r0 (CVE-2026-107496, -88823, -95691, -95692, High): both take
# 3.5.10-r0, pinned like zlib: r1 (built 2026-11-18T23:31Z) fixed those; r2 (built 2026-12-01T06:11Z, also fixes
# CVE-2026-107493 and CVE-2026-124709) replaced it that day; 3.5.10-r0 (built 2026-12-01T15:27Z, also fixes
# CVE-2026-84785, -84786, -107494, -120666 and -121482) replaced r2 the same day and is pinned on the owner's
# release-age override (2026-12-02).
# The base's busybox, busybox-binsh and ssl_client 1.37.0-r31 fail Grype on CVE-2026-140044 (High): all three take
# 1.37.0-r32 (built 2026-12-01T09:54Z), pinned like zlib under the openssl override (owner to confirm, #292).
ARG ZLIB_VERSION=1.4-r0
ARG OPENSSL_VERSION=3.5.10-r0
ARG BUSYBOX_VERSION=1.37.0-r32
RUN apk add --no-cache "zlib=${ZLIB_VERSION}" "libcrypto3=${OPENSSL_VERSION}" "libssl3=${OPENSSL_VERSION}" \
    "busybox=${BUSYBOX_VERSION}" "busybox-binsh=${BUSYBOX_VERSION}" "ssl_client=${BUSYBOX_VERSION}" \
  && apk del curl \
  && mkdir -p /data/access /config \
  && chown -R 65533:65533 /data /config
# P12b: site.caddy imports phase-<RWS_SITE_PHASE>.caddy from its own directory: both phases ship, compose picks one.
COPY deploy/web/Caddyfile deploy/web/default-log.caddy deploy/web/site.caddy deploy/web/phase-prelaunch.caddy deploy/web/phase-launch.caddy deploy/web/edge-https.caddy deploy/web/edge-http.caddy deploy/web/Caddyfile.owner deploy/web/owner.caddy /etc/caddy/
COPY --from=build /src/apps/web/dist /srv/www
USER 65533:65533

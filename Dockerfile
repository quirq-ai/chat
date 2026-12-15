# quirq chat as one container: docker build --platform linux/amd64 -t REPO:latest .
# Public settings come in as build args; CLERK_SECRET_KEY is only ever set in the running app's environment.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
ENV NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=$NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# SearXNG, the web_search tool's search engine, at a fixed commit checked by its checksum. It is
# AGPL-3.0 software, run unmodified as its own process next to the app.
FROM node:22-slim AS search
ARG SEARXNG_COMMIT=24d2ed53d4df3d2693700beae5c2db3a610e67e3
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv && rm -rf /var/lib/apt/lists/*
ADD --checksum=sha256:cdc14424cdec78e624d4e2cd3748d147630c110073f6ad678af0a2435549415a \
    https://github.com/searxng/searxng/archive/${SEARXNG_COMMIT}.tar.gz /tmp/searxng.tar.gz
WORKDIR /opt/searxng
RUN tar -xzf /tmp/searxng.tar.gz --strip-components=1 \
      searxng-${SEARXNG_COMMIT}/searx searxng-${SEARXNG_COMMIT}/requirements.txt searxng-${SEARXNG_COMMIT}/requirements-server.txt \
 && python3 -m venv .venv \
 && .venv/bin/pip install --no-cache-dir --disable-pip-version-check -r requirements.txt -r requirements-server.txt \
 && printf '%s\n' \
      "VERSION_STRING = \"2026.12.12+${SEARXNG_COMMIT%"${SEARXNG_COMMIT#???????}"}\"" \
      "VERSION_TAG = \"2026.12.12+${SEARXNG_COMMIT%"${SEARXNG_COMMIT#???????}"}\"" \
      "DOCKER_TAG = \"2026.12.12-${SEARXNG_COMMIT%"${SEARXNG_COMMIT#???????}"}\"" \
      'GIT_URL = "https://github.com/searxng/searxng"' 'GIT_BRANCH = "master"' > searx/version_frozen.py \
 && .venv/bin/python -m compileall -q searx \
 && .venv/bin/pip uninstall -y -q pip setuptools \
 && rm -rf requirements*.txt /tmp/searxng.tar.gz

FROM node:22-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/*
ARG NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
ARG INFERENCE_BASE_URL
ARG INFERENCE_MODEL=""
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 DATA_DIR=/data \
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=$NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY \
    INFERENCE_BASE_URL=$INFERENCE_BASE_URL INFERENCE_MODEL=$INFERENCE_MODEL \
    NODE_OPTIONS=--disable-warning=ExperimentalWarning
COPY --from=search /opt/searxng /opt/searxng
COPY searxng/settings.yml /opt/searxng/settings.yml
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY docker-start.sh /usr/local/bin/start
EXPOSE 3000
CMD ["start"]

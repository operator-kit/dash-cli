ARG NODE_VERSION=24.13.0

# Build and pack with the pinned Node version, as the release does.
FROM node:24.13.0-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm pack --pack-destination /tmp && mv /tmp/*.tgz /tmp/package.tgz

# Install the tarball the way a user would, with no source or node_modules.
FROM node:${NODE_VERSION}-bookworm-slim
COPY --from=build /tmp/package.tgz /tmp/package.tgz
RUN npm install -g /tmp/package.tgz
WORKDIR /e2e
COPY e2e/run.sh ./

ENV HOME=/tmp/dash-home

CMD ["sh", "run.sh"]

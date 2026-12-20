# Runs the installed shell functions in real bash, zsh and PowerShell.
FROM node:24.13.0-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm pack --pack-destination /tmp && mv /tmp/*.tgz /tmp/package.tgz

FROM mcr.microsoft.com/powershell:7.4-ubuntu-22.04
RUN apt-get update && apt-get install -y --no-install-recommends zsh && rm -rf /var/lib/apt/lists/*
COPY --from=node:24.13.0-bookworm-slim /usr/local /usr/local
COPY --from=build /tmp/package.tgz /tmp/package.tgz
RUN npm install -g /tmp/package.tgz

# The PowerShell function expects npm's Windows layout, where the command sits
# beside node_modules. Recreate it so the function can run unmodified on Linux.
RUN npm install --prefix /winprefix /tmp/package.tgz \
  && ln -s node_modules/dash-cli/dist/index.js /winprefix/dash-cli

WORKDIR /e2e
COPY e2e/shells.test.mjs ./
CMD ["node", "--test", "--test-reporter=spec", "shells.test.mjs"]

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

# On Windows npm puts the command beside node_modules, and the PowerShell function
# looks there first. Recreate that layout to test it on Linux too.
RUN npm install --prefix /winprefix /tmp/package.tgz \
  && ln -s node_modules/@operatorkit/dash-cli/dist/index.js /winprefix/dash-cli

WORKDIR /e2e
COPY e2e/shells.test.mjs ./
CMD ["node", "--test", "--test-reporter=spec", "shells.test.mjs"]

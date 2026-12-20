#!/bin/bash
# Runs once as root inside the new Ubuntu in WSL. Installs the shells and tools
# that the shell tests need, like shells.Dockerfile does for Docker.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

# An ordinary user, as Ubuntu's own first start creates.
useradd -m -s /bin/bash tester
printf '[user]\ndefault=tester\n' > /etc/wsl.conf

apt-get update -qq
apt-get install -y -qq zsh xz-utils curl ca-certificates > /dev/null
cd /tmp
fetch() { curl -fsSLo "$2" "$1"; echo "$3  $2" | sha256sum -c --quiet -; }
fetch https://nodejs.org/dist/v24.13.0/node-v24.13.0-linux-x64.tar.xz node.tar.xz e798599612f4bb71333a3397ab0d095fd62214e115aea45aa858a145fc72d67e
fetch https://github.com/PowerShell/PowerShell/releases/download/v7.4.22/powershell_7.4.22-1.deb_amd64.deb pwsh.deb c9053b126a7b8a9872b9933ab3a64ce9d5b6e54d2dcb6fcc5243558e0bda4649
tar -xJf node.tar.xz -C /usr/local --strip-components 1
apt-get install -y -qq ./pwsh.deb > /dev/null
rm node.tar.xz pwsh.deb
mkdir /e2e
echo "node $(node --version), $(zsh --version), $(pwsh --version)"

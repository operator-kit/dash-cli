#!/usr/bin/env bash
# Local Windows test VM (QEMU/KVM, Windows Server Core evaluation).
#
#   vm.sh build   Install Windows once and keep the disk as a clean base.
#   vm.sh test [name]
#                 Boot a throwaway copy, install the packed tarball, run tests.
#                 With a name, run only the tests that match it.
#   vm.sh build-wsl
#                 Add WSL 2 with Ubuntu on top of that disk, once.
#   vm.sh test-wsl [name]
#                 Run the same tests in Ubuntu instead.
#   vm.sh shell   Boot a throwaway copy and open a PowerShell prompt in it.
#
# Building accepts Microsoft's evaluation terms for Windows Server 2025:
# https://www.microsoft.com/evalcenter/evaluate-windows-server-2025
# The VM needs about 6 GB for the download and up to 40 GB for its disk. Set
# DASH_WINDOWS_VM_DIR to choose where they go.
set -euo pipefail

VM_DIR=${DASH_WINDOWS_VM_DIR:-$HOME/.cache/dash-windows-vm}
PORT=${DASH_WINDOWS_VM_PORT:-22022}
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
ISO=$VM_DIR/server2025-eval.iso
BASE=$VM_DIR/base.qcow2
KEY=$VM_DIR/id_ed25519

ISO_URL=https://software-static.download.prss.microsoft.com/dbazure/888969d5-f34g-4e03-ac9d-1f9786c66749/26100.1742.240906-0331.ge_release_svc_refresh_SERVER_EVAL_x64FRE_en-us.iso
ISO_SIZE=6014152704
INSTALLERS=(
  "https://nodejs.org/dist/v24.13.0/node-v24.13.0-x64.msi 1a5f0cd914386f3be2fbaf03ad9fff808a588ce50d2e155f338fad5530575f18"
  "https://github.com/PowerShell/PowerShell/releases/download/v7.4.22/PowerShell-7.4.22-win-x64.msi 78e819df51a672fba8362258a19db0e681452dcee6fee63c60bcb5aa45d1b859"
  "https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/Git-2.56.1.2-64-bit.exe 4666c08263a3d9e2b2631cc27a4b4b4fac67ce9815470b8fe10219dc09bd8b1f"
)
WSL_BASE=$VM_DIR/wsl.qcow2
WSL_DOWNLOADS=(
  "https://github.com/microsoft/WSL/releases/download/3.0.5/wsl.3.0.5.0.x64.msi 2313efc5873e3f8552f42e77f950fabd913c0289078fa89d2100f3421a525eaa wsl.msi"
  "https://releases.ubuntu.com/24.04.5/ubuntu-24.04.5-wsl-amd64.wsl bb415d824822c4b878125729af451a5d18fb13d1cf5cbed9a7393ad64ac6039e ubuntu.wsl"
)
NODE_PTY_VERSION=1.1.0
NODE_PTY_SHA256=c7517f19083ddcb05f276904680eb2b11a6b5ecab778b8e4e5685a6d645b3f60

QEMU_PID=
RUN_DIR=

die() { echo "error: $*" >&2; exit 1; }

cleanup() {
  if [ -n "$QEMU_PID" ]; then kill "$QEMU_PID" 2>/dev/null || true; wait "$QEMU_PID" 2>/dev/null || true; fi
  if [ -n "$RUN_DIR" ]; then rm -rf "$RUN_DIR"; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# WSL 2 is a virtual machine itself. Windows doesn't start with that turned on if it
# sees the newest features of 12th generation and later Intel processors.
MEMORY=6G
CPU=host,hv_relaxed,hv_vapic,hv_time,hv_spinlocks=0x1fff
use_wsl_hardware() {
  MEMORY=8G
  CPU=$CPU,hv_vpindex,hv_runtime,hv_synic,hv_stimer,hv_frequencies
  if grep -qm1 GenuineIntel /proc/cpuinfo; then CPU=$CPU,level=30,-waitpkg; fi
}

# start_vm <disk> <user-network options> [extra qemu arguments...]
start_vm() {
  local disk=$1 net=$2
  shift 2
  qemu-system-x86_64 \
    -name dash-windows -machine q35 -accel kvm \
    -cpu "$CPU" -smp 6 -m "$MEMORY" \
    -drive "file=$disk,format=qcow2,if=ide,index=0,cache=unsafe,discard=unmap" \
    -nic "user,model=e1000e,$net" \
    -rtc base=utc -vga std -display none \
    -serial "file:$VM_DIR/serial.log" \
    -monitor "unix:$VM_DIR/monitor.sock,server,nowait" \
    "$@" &
  QEMU_PID=$!
}

# Use only the VM's key, not the user's SSH config or agent.
SSH_OPTIONS=(-F /dev/null -o IdentityAgent=none -o IdentitiesOnly=yes -i "$KEY" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=5)
vm_ssh() { ssh "${SSH_OPTIONS[@]}" -p "$PORT" Administrator@127.0.0.1 "$@"; }
vm_scp() { scp -q "${SSH_OPTIONS[@]}" -P "$PORT" "$@"; }

download() {
  mkdir -p "$VM_DIR/installers"
  if [ "$(stat -c %s "$ISO" 2>/dev/null || echo 0)" != "$ISO_SIZE" ]; then
    curl -fL --retry 5 -C - -o "$ISO" "$ISO_URL"
  fi
  local entry url sum file
  for entry in "${INSTALLERS[@]}"; do
    read -r url sum <<<"$entry"
    file=$VM_DIR/installers/${url##*/}
    [ -f "$file" ] || curl -fL -o "$file" "$url"
    echo "$sum  $file" | sha256sum -c --quiet - || die "checksum mismatch: $file"
  done
}

build() {
  [ -r /dev/kvm ] && [ -w /dev/kvm ] || die "no access to /dev/kvm"
  [ ! -e "$BASE" ] || die "$BASE already exists; delete it to rebuild"
  download
  [ -f "$KEY" ] || ssh-keygen -q -t ed25519 -N "" -C dash-windows-vm -f "$KEY"

  # Windows Setup reads autounattend.xml from any attached disc.
  RUN_DIR=$(mktemp -d "$VM_DIR/build.XXXXXX")
  local password
  password="Dash-$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
  mkdir "$RUN_DIR/media"
  sed "s/@PASSWORD@/$password/g" "$HERE/autounattend.xml" > "$RUN_DIR/media/autounattend.xml"
  cp "$HERE/setup.ps1" "$KEY.pub" "$VM_DIR"/installers/* "$RUN_DIR/media/"
  genisoimage -quiet -J -joliet-long -r -V DASHSETUP -o "$RUN_DIR/setup.iso" "$RUN_DIR/media"

  qemu-img create -q -f qcow2 "$RUN_DIR/disk.qcow2" 40G
  echo "Installing Windows. This runs unattended and shuts the VM down when done."
  start_vm "$RUN_DIR/disk.qcow2" "id=net0" -boot once=d \
    -drive "file=$ISO,media=cdrom,if=ide,index=1,readonly=on" \
    -drive "file=$RUN_DIR/setup.iso,media=cdrom,if=ide,index=2,readonly=on"
  wait "$QEMU_PID" || die "the VM stopped unexpectedly"
  QEMU_PID=

  grep -aq "SETUP-RESULT: ok" "$VM_DIR/serial.log" || { cat "$VM_DIR/serial.log" >&2; die "setup failed inside Windows"; }
  mv "$RUN_DIR/disk.qcow2" "$BASE"
  chmod a-w "$BASE"
  echo "Built $BASE"
}

# Boots a copy-on-write overlay, so the base disk never changes.
# boot_copy <base disk> [extra user-network options]
boot_copy() {
  RUN_DIR=$(mktemp -d "$VM_DIR/run.XXXXXX")
  qemu-img create -q -f qcow2 -b "$1" -F qcow2 "$RUN_DIR/disk.qcow2"
  start_vm "$RUN_DIR/disk.qcow2" "${2:+$2,}hostfwd=tcp:127.0.0.1:$PORT-:22"
  wait_for_windows
}

# Blocks all network traffic except the forwarded SSH port.
OFFLINE=restrict=on

wait_for_windows() {
  local deadline=$((SECONDS + 180))
  until vm_ssh exit 2>/dev/null; do
    kill -0 "$QEMU_PID" 2>/dev/null || die "the VM stopped unexpectedly"
    [ $SECONDS -lt $deadline ] || die "timed out waiting for Windows to boot"
    sleep 1
  done
}

build_wsl() {
  [ -f "$BASE" ] || die "no base disk; run: $0 build"
  [ ! -e "$WSL_BASE" ] || die "$WSL_BASE already exists; delete it to rebuild"
  mkdir -p "$VM_DIR/wsl"
  local entry url sum file
  for entry in "${WSL_DOWNLOADS[@]}"; do
    read -r url sum file <<<"$entry"
    file=$VM_DIR/wsl/$file
    [ -f "$file" ] || curl -fL -o "$file" "$url"
    echo "$sum  $file" | sha256sum -c --quiet - || die "checksum mismatch: $file"
  done

  use_wsl_hardware
  boot_copy "$BASE"
  echo "Installing WSL and Ubuntu. This takes a few minutes."
  vm_ssh powershell -NoProfile -Command '"$ProgressPreference = \"SilentlyContinue\"; Enable-WindowsOptionalFeature -Online -NoRestart -All -FeatureName VirtualMachinePlatform | Out-Null"'
  vm_scp "$VM_DIR/wsl/wsl.msi" "$VM_DIR/wsl/ubuntu.wsl" "$HERE/wsl-setup.sh" Administrator@127.0.0.1:C:/
  vm_ssh 'start /wait msiexec /i C:\wsl.msi /qn /norestart'
  vm_ssh 'shutdown /r /t 0'
  sleep 20
  wait_for_windows
  vm_ssh "$WSL --import Ubuntu C:\\wsl C:\\ubuntu.wsl --version 2" | tr -d '\0'
  vm_ssh "$WSL -d Ubuntu -u root -- bash /mnt/c/wsl-setup.sh"
  vm_ssh "$WSL --shutdown & del C:\\wsl.msi C:\\ubuntu.wsl C:\\wsl-setup.sh & shutdown /s /t 0"
  wait "$QEMU_PID" || die "the VM stopped unexpectedly"
  QEMU_PID=
  mv "$RUN_DIR/disk.qcow2" "$WSL_BASE"
  chmod a-w "$WSL_BASE"
  echo "Built $WSL_BASE"
}
WSL='"C:\Program Files\WSL\wsl.exe"'

run_wsl_tests() {
  [ -f "$WSL_BASE" ] || die "no WSL disk; run: $0 build-wsl"
  docker build -q -f "$REPO/e2e/Dockerfile" --target build -t dashcli-unit "$REPO" >/dev/null

  use_wsl_hardware
  boot_copy "$WSL_BASE" "$OFFLINE"
  docker run --rm dashcli-unit cat /tmp/package.tgz > "$RUN_DIR/package.tgz"
  # A script, so that the name doesn't have to survive quoting in cmd.
  printf 'cd /e2e && node --test --test-reporter=spec %s shells.test.mjs\n' \
    "${1:+$(printf %q "--test-name-pattern=$1")}" > "$RUN_DIR/test.sh"
  vm_scp "$RUN_DIR/package.tgz" "$RUN_DIR/test.sh" "$REPO/e2e/shells.test.mjs" Administrator@127.0.0.1:C:/
  vm_ssh "$WSL -d Ubuntu -u root -- bash -c \"npm install -g --offline --no-audit --no-fund /mnt/c/package.tgz && cp /mnt/c/shells.test.mjs /e2e/\""
  vm_ssh "$WSL -d Ubuntu -- bash -l /mnt/c/test.sh"
}

run_tests() {
  local filter=${1:+--test-name-pattern=\"$1\"}
  # Windows has no `script` command, so the picker tests use node-pty.
  local pty=$VM_DIR/node-pty-$NODE_PTY_VERSION.tgz
  [ -f "$pty" ] || curl -fsSL -o "$pty" "https://registry.npmjs.org/node-pty/-/node-pty-$NODE_PTY_VERSION.tgz"
  echo "$NODE_PTY_SHA256  $pty" | sha256sum -c --quiet - || die "checksum mismatch: $pty"
  docker build -q -f "$REPO/e2e/Dockerfile" --target build -t dashcli-unit "$REPO" >/dev/null

  [ -f "$BASE" ] || die "no base disk; run: $0 build"
  boot_copy "$BASE" "$OFFLINE"
  docker run --rm dashcli-unit cat /tmp/package.tgz > "$RUN_DIR/package.tgz"
  cp "$pty" "$RUN_DIR/node-pty.tgz"
  vm_ssh "mkdir C:\\e2e\\node_modules\\node-pty"
  vm_scp "$RUN_DIR/package.tgz" "$RUN_DIR/node-pty.tgz" "$REPO/e2e/shells.test.mjs" Administrator@127.0.0.1:C:/e2e/
  vm_ssh "cd /d C:\\e2e && tar -xf node-pty.tgz --strip-components 1 -C node_modules\\node-pty && npm install -g --offline --no-audit --no-fund package.tgz"
  # node-pty keeps Node running on Windows after its terminals close.
  vm_ssh "cd /d C:\\e2e && set DASH_TEST_DISPOSABLE=1&& node --test --test-force-exit --test-reporter=spec $filter shells.test.mjs"
}

case "${1:-}" in
  build) build ;;
  test) run_tests "${2:-}" ;;
  build-wsl) build_wsl ;;
  test-wsl) run_wsl_tests "${2:-}" ;;
  shell) boot_copy "$BASE" "$OFFLINE"; ssh -t "${SSH_OPTIONS[@]}" -p "$PORT" Administrator@127.0.0.1 powershell -NoLogo || true ;;
  *) sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac

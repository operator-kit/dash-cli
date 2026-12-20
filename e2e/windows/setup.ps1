# Runs once inside the new VM. Installs the tools the shell tests need, enables
# SSH, then shuts down so vm.sh can keep the disk as a clean starting point.
$ErrorActionPreference = "Stop"
Start-Transcript C:\setup.log

function Install($file, $arguments) {
    $process = Start-Process $file -ArgumentList $arguments -Wait -PassThru
    if ($process.ExitCode -notin 0, 3010) { throw "$file exited with $($process.ExitCode)" }
}

try {
    $media = $PSScriptRoot.TrimEnd("\")
    $node = (Get-Item "$media\node-*.msi").FullName
    $pwsh = (Get-Item "$media\PowerShell-*.msi").FullName
    $git = (Get-Item "$media\Git-*.exe").FullName
    Install msiexec.exe "/i `"$node`" /qn /norestart"
    Install msiexec.exe "/i `"$pwsh`" /qn /norestart"
    Install $git "/VERYSILENT /NORESTART /SUPPRESSMSGBOXES"

    # Background work that would slow down or disturb short test runs.
    Set-Service wuauserv -StartupType Disabled
    Set-MpPreference -DisableRealtimeMonitoring $true -ErrorAction SilentlyContinue
    powercfg /hibernate off

    if (-not (Get-Service sshd -ErrorAction SilentlyContinue)) {
        Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0 | Out-Null
    }
    $keys = "$env:ProgramData\ssh\administrators_authorized_keys"
    New-Item -ItemType Directory -Force (Split-Path $keys) | Out-Null
    Copy-Item "$media\id_ed25519.pub" $keys -Force
    attrib -R $keys
    icacls $keys /inheritance:r /grant "Administrators:F" /grant "SYSTEM:F" | Out-Null
    Set-Service sshd -StartupType Automatic
    New-NetFirewallRule -Name dash-ssh -DisplayName "SSH for tests" -Direction Inbound -Protocol TCP -LocalPort 22 -Action Allow | Out-Null

    # The evaluation must activate online within 10 days. Do it now, because
    # every test run goes back to this disk.
    for ($i = 0; $i -lt 10; $i++) {
        cscript //nologo C:\Windows\System32\slmgr.vbs /ato
        if (cscript //nologo C:\Windows\System32\slmgr.vbs /dli | Select-String "Licensed") { break }
        Start-Sleep 15
    }
    cscript //nologo C:\Windows\System32\slmgr.vbs /xpr
    "ok" | Set-Content C:\setup-result.txt
} catch {
    $_ | Out-String | Set-Content C:\setup-result.txt
}
Stop-Transcript
# Serial port output lets vm.sh report the result without logging in.
$port = New-Object System.IO.Ports.SerialPort COM1, 115200
$port.Open()
$port.WriteLine("SETUP-RESULT: " + (Get-Content C:\setup-result.txt -Raw).Trim())
$port.Write((Get-Content C:\setup.log -Raw))
$port.Close()
Stop-Computer -Force

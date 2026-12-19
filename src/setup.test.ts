import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What version 1.0.0 wrote to PowerShell profiles.
const POWERSHELL_BLOCK_1_0_0 = String.raw`
# Dash CLI: Navigate to projects
function dash {
    $rawLine = $MyInvocation.Line
    $rawArgs = ""
    if ($rawLine -match '\b(d|dash)\s+(.*)$') {
        $rawArgs = $Matches[2]
    }
    $exe = if ($IsWindows -or $PSVersionTable.PSVersion -lt "6.0") { ".exe" } else { "" }
    $cmdSource = (Get-Command dash-cli).Source
    $npmPrefix = Split-Path $cmdSource
    $scriptPath = Join-Path $npmPrefix "node_modules\dash-cli\dist\index.js"
    if ($rawArgs) {
        Invoke-Expression "node$exe ${"`"}"$scriptPath${"`"}" $rawArgs"
    } else {
        & dash-cli
    }
    $cmdFile = "/home/me/.dash-cli/last-command"
    if (Test-Path $cmdFile) {
        $commands = Get-Content $cmdFile -Raw
        if ($commands) { Invoke-Expression $commands }
        Remove-Item $cmdFile -Force -ErrorAction SilentlyContinue
    }
}
Set-Alias -Name d -Value dash
`;

let home: string;
let answers: string[];
const close = vi.fn();

async function importSetup() {
  vi.resetModules();
  vi.doMock("node:os", async (importOriginal) => ({
    ...(await importOriginal<typeof import("node:os")>()),
    homedir: () => home,
  }));
  vi.doMock("node:readline", () => ({
    createInterface: () => ({
      question: (_prompt: string, callback: (answer: string) => void) => {
        callback(answers.shift() ?? "");
      },
      close,
    }),
  }));
  return import("./setup.js");
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "dash-setup-"));
  answers = [];
  close.mockClear();
  process.env.DASH_CLI_DOCUMENTS_DIR = join(home, "Documents");
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.doUnmock("node:os");
  vi.doUnmock("node:readline");
  vi.resetModules();
  delete process.env.DASH_CLI_DOCUMENTS_DIR;
  rmSync(home, { recursive: true, force: true });
});

describe("setup", () => {
  it("sets up and uninstalls Bash integration with an alias", async () => {
    const projectsDir = join(home, "projects");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(projectsDir);
    answers = [projectsDir];
    const { runSetup, runUninstall } = await importSetup();

    await runSetup("bash", "--alias");

    const bashrc = join(home, ".bashrc");
    expect(readFileSync(bashrc, "utf-8")).toContain("dash-cli");
    expect(readFileSync(bashrc, "utf-8")).toContain("alias d=dash");
    expect(JSON.parse(readFileSync(join(home, ".dash-cli", "settings.json"), "utf-8"))).toMatchObject({
      projectsDir,
    });
    expect(close).toHaveBeenCalledTimes(1);

    await runUninstall("bash");

    expect(readFileSync(bashrc, "utf-8")).not.toContain("# Dash CLI:");
    expect(existsSync(`${bashrc}.bkp`)).toBe(true);
  });

  it("sets up and uninstalls PowerShell integration", async () => {
    const projectsDir = join(home, "projects");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(projectsDir);
    answers = [projectsDir, "n"];
    const { runSetup, runUninstall } = await importSetup();

    await runSetup("powershell");

    const profilePath = process.platform === "win32"
      ? join(home, "Documents", "WindowsPowerShell", "Microsoft.PowerShell_profile.ps1")
      : join(home, ".config", "powershell", "Microsoft.PowerShell_profile.ps1");
    const profile = readFileSync(profilePath, "utf-8");
    expect(profile).toContain("function dash");
    expect(profile).not.toContain("Set-Alias -Name d -Value dash");

    await runUninstall("powershell");

    expect(readFileSync(profilePath, "utf-8")).not.toContain("# Dash CLI:");
  });

  it("replaces the PowerShell function from an earlier version", async () => {
    const { mkdirSync, writeFileSync } = await import("node:fs");
    const { dirname } = await import("node:path");
    const projectsDir = join(home, "projects");
    const profilePath = process.platform === "win32"
      ? join(home, "Documents", "WindowsPowerShell", "Microsoft.PowerShell_profile.ps1")
      : join(home, ".config", "powershell", "Microsoft.PowerShell_profile.ps1");
    mkdirSync(projectsDir);
    mkdirSync(dirname(profilePath), { recursive: true });
    writeFileSync(profilePath, `$before = 1\n${POWERSHELL_BLOCK_1_0_0}$after = 1\n`);
    answers = [projectsDir];
    const { runSetup } = await importSetup();

    await runSetup("powershell", "--alias");

    const profile = readFileSync(profilePath, "utf-8");
    expect(profile.split("# Dash CLI:")).toHaveLength(2);
    expect(profile.split("Set-Alias -Name d")).toHaveLength(2);
    expect(profile).not.toContain("(d|dash)");
    expect(profile).toMatch(/^\$before = 1\n/);
    expect(profile).toContain("$after = 1\n");
  });

  it("rejects unknown shells", async () => {
    const { runUninstall } = await importSetup();
    const exit = vi.spyOn(process, "exit").mockImplementation((() => {
      throw new Error("exit");
    }) as never);

    await expect(runUninstall("fish")).rejects.toThrow("exit");
    expect(exit).toHaveBeenCalledWith(1);
  });
});

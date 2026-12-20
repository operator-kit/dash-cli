import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What Dash wrote to PowerShell profiles before it was on npm.
const OLD_POWERSHELL_BLOCK = String.raw`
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
let taken: Record<string, { description: string; essential: boolean }>;
/** Labels to pick from menus, or null to ask by text, as for piped input. */
let picks: string[] | null;
let menus: { labels: string[]; initial: string }[];
const close = vi.fn();

async function importSetup() {
  vi.resetModules();
  vi.doMock("node:os", async (importOriginal) => ({
    ...(await importOriginal<typeof import("node:os")>()),
    homedir: () => home,
  }));
  vi.doMock("./prompt.js", async (importOriginal) => {
    const { PromptClosedError } = await importOriginal<typeof import("./prompt.js")>();
    class Prompt {
      close = close;
      async ask() {
        const answer = answers.shift();
        if (answer === undefined) throw new PromptClosedError();
        return answer;
      }
      async confirm() {
        return (await this.ask()) === "y";
      }
    }
    return { Prompt, PromptClosedError };
  });
  vi.doMock("./menu.js", () => ({
    canShowMenu: () => picks !== null,
    showMenu: async (_title: string, items: { label: string; value: unknown }[], initialIndex = 0) => {
      menus.push({ labels: items.map((item) => item.label), initial: items[initialIndex].label });
      const pick = picks?.shift();
      const item = items.find(({ label }) => label === pick);
      if (!item) throw new (await import("./prompt.js")).PromptClosedError();
      return item.value;
    },
    askText: async () => answers.shift(),
  }));
  vi.doMock("./command-name.js", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./command-name.js")>()),
    findExistingCommand: (name: string) => taken[name] ?? null,
  }));
  return import("./setup.js");
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "dash-setup-"));
  answers = [];
  taken = {};
  picks = null;
  menus = [];
  close.mockClear();
  process.env.DASH_CLI_DOCUMENTS_DIR = join(home, "Documents");
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.doUnmock("node:os");
  vi.doUnmock("./prompt.js");
  vi.doUnmock("./menu.js");
  vi.doUnmock("./command-name.js");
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

    await runSetup(["bash", "--alias"]);

    const bashrc = join(home, ".bashrc");
    expect(readFileSync(bashrc, "utf-8")).toContain("dashcli");
    expect(readFileSync(bashrc, "utf-8")).toContain("alias d=dashcli\n");
    expect(JSON.parse(readFileSync(join(home, ".dash-cli", "settings.json"), "utf-8"))).toMatchObject({
      projectsDir,
    });
    expect(close).toHaveBeenCalledTimes(1);

    await runUninstall("bash");

    expect(readFileSync(bashrc, "utf-8")).not.toContain("# Dash CLI:");
    expect(existsSync(`${bashrc}.bkp`)).toBe(true);
  });

  it.each([
    ["PowerShell", [String.raw`C:\Users\me\Documents\PowerShell\Modules`, String.raw`C:\Program Files\PowerShell\Modules`]],
    ["PowerShell", [String.raw`D:\custom`, String.raw`C:\Program Files\PowerShell\Modules`]],
    ["PowerShell", [String.raw`C:\Users\me\Documents\PowerShell\Modules`, String.raw`C:\Users\me\Documents\WindowsPowerShell\Modules`]],
    ["WindowsPowerShell", [String.raw`C:\Users\me\OneDrive\Documents\WindowsPowerShell\Modules`]],
    [null, []],
  ])("recognises %s by its module folders (%j)", async (expected, added) => {
    const { getCallingPowerShellFolder } = await importSetup();
    const onEveryComputer = [
      String.raw`C:\Program Files\WindowsPowerShell\Modules`,
      String.raw`C:\Windows\system32\WindowsPowerShell\v1.0\Modules`,
      "C:\\Program Files\\Microsoft SQL Server\\130\\Tools\\PowerShell\\Modules\\",
    ];
    const modulePath = [...added, ...onEveryComputer].join(";");
    expect(getCallingPowerShellFolder(modulePath, String.raw`C:\Program Files`)).toBe(expected);
  });

  it("sets up and uninstalls PowerShell integration", async () => {
    vi.stubEnv("PSModulePath", ""); // It says which PowerShell version started the tests
    const projectsDir = join(home, "projects");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(projectsDir);
    answers = [projectsDir, "none"];
    const { runSetup, runUninstall } = await importSetup();

    await runSetup(["powershell"]);

    const profilePath = process.platform === "win32"
      ? join(home, "Documents", "WindowsPowerShell", "Microsoft.PowerShell_profile.ps1")
      : join(home, ".config", "powershell", "Microsoft.PowerShell_profile.ps1");
    const profile = readFileSync(profilePath, "utf-8");
    expect(profile).toContain("function dashcli");
    expect(profile).not.toContain("Set-Alias");
    // The function still works with a wrong path, but not as npm installs it.
    const { name } = JSON.parse(readFileSync("package.json", "utf-8"));
    expect(profile).toContain(`"node_modules\\${name.replace("/", "\\")}\\dist\\index.js"`);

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
    writeFileSync(profilePath, `$before = 1\n${OLD_POWERSHELL_BLOCK}$after = 1\n`);
    answers = [projectsDir];
    const { runSetup } = await importSetup();

    await runSetup(["powershell", "--alias"]);

    const profile = readFileSync(profilePath, "utf-8");
    expect(profile.split("# Dash CLI:")).toHaveLength(2);
    expect(profile.split("Set-Alias -Name d")).toHaveLength(2);
    expect(profile).not.toContain("(d|dash)");
    expect(profile).toMatch(/^\$before = 1\n/);
    expect(profile).toContain("$after = 1\n");
  });

  describe("shortcut question", () => {
    let bashrc: string;
    const shortcutIn = (file: string) => readFileSync(file, "utf-8").match(/^alias (\S+)=dashcli$/m)?.[1];

    async function setup(...replies: string[]) {
      const { mkdirSync } = await import("node:fs");
      mkdirSync(join(home, "projects"), { recursive: true });
      answers = ["~/projects", ...replies];
      const { runSetup } = await importSetup();
      await runSetup(["bash"]);
    }

    beforeEach(() => {
      bashrc = join(home, ".bashrc");
    });

    it.each([["", "d"], ["p", "p"], ["something", "something"], ["none", undefined], ["dashcli", undefined]])(
      "turns %j into %s",
      async (reply, expected) => {
        await setup(reply);
        expect(shortcutIn(bashrc)).toBe(expected);
      }
    );

    it("asks again for names that can't work", async () => {
      taken = { cd: { description: "cd is a shell builtin", essential: true } };
      await setup("two words", "$(id)", "if", "cd", "ok");
      expect(shortcutIn(bashrc)).toBe("ok");
    });

    it("asks before using a name that's taken", async () => {
      taken = { d: { description: "d is a shell function", essential: false } };
      await setup("d", "n", "go");
      expect(shortcutIn(bashrc)).toBe("go");
      await setup("d", "y");
      expect(shortcutIn(bashrc)).toBe("d");
    });

    it("says which projects folder an empty answer gives", async () => {
      const log = vi.mocked(console.log);
      answers = ["", ""];
      await (await importSetup()).runSetup(["bash"]);
      expect(log).toHaveBeenCalledWith(`Leave empty to use ${process.cwd()} (current folder)`);

      answers = ["", ""];
      await (await importSetup()).runSetup(["bash"]);
      expect(log).toHaveBeenCalledWith(`Leave empty to keep ${process.cwd()}`);
    });

    it("offers the default, another name or no shortcut in a menu", async () => {
      picks = ["d"];
      await setup();
      expect(menus).toEqual([{ labels: ["d", "Another name", "No shortcut"], initial: "d" }]);
      expect(shortcutIn(bashrc)).toBe("d");

      picks = ["Another name"];
      await setup("if", "go");
      expect(shortcutIn(bashrc)).toBe("go");

      picks = ["No shortcut"];
      await setup();
      expect(menus.at(-1)).toEqual({ labels: ["go", "d", "Another name", "No shortcut"], initial: "go" });
      expect(shortcutIn(bashrc)).toBeUndefined();

      picks = ["d"];
      await setup();
      expect(menus.at(-1)?.initial).toBe("No shortcut");
    });

    it("goes back to the menu without a name, or if a taken name is turned down", async () => {
      taken = { d: { description: "d is a shell function", essential: false } };
      picks = ["Another name", "d", "No", "No shortcut"];
      await setup("");
      expect(menus).toHaveLength(4);
      expect(shortcutIn(bashrc)).toBeUndefined();

      picks = ["d", "Yes"];
      await setup();
      expect(shortcutIn(bashrc)).toBe("d");
    });

    it("changes nothing if the menu is cancelled", async () => {
      picks = [];
      vi.spyOn(process, "exit").mockImplementation((() => {
        throw new Error("exit");
      }) as never);
      await expect(setup()).rejects.toThrow("exit");
      expect(existsSync(bashrc)).toBe(false);
    });

    it("keeps the current choice when setup runs again", async () => {
      await setup("something");
      await setup("");
      expect(shortcutIn(bashrc)).toBe("something");
      await setup("none");
      await setup("");
      expect(shortcutIn(bashrc)).toBeUndefined();
    });

    it.each([
      ["dash", "alias d=dash\n", "d"],
      ["dash", "", "dash"],
      ["dash-cli", "alias go=dash-cli\n", "go"],
      ["dash-cli", "", undefined],
    ])("keeps what an earlier version set up (%s, %j)", async (name, alias, expected) => {
      const { writeFileSync } = await import("node:fs");
      writeFileSync(bashrc, `A=1\n\n# Dash CLI: Navigate to projects\n${name}() {\n    command dash-cli "$@"\n}\n${alias}B=2\n`);
      await setup("");
      const content = readFileSync(bashrc, "utf-8");
      expect(shortcutIn(bashrc)).toBe(expected);
      expect(content).not.toMatch(/^dash(-cli)?\(\)|command dash-cli|=dash(-cli)?$/m);
      expect(content).toMatch(/^A=1\n\nB=2\n/);
    });

    it("changes nothing if it's stopped halfway", async () => {
      const { writeFileSync } = await import("node:fs");
      writeFileSync(bashrc, "A=1\n");
      vi.spyOn(process, "exit").mockImplementation((() => {
        throw new Error("exit");
      }) as never);

      await expect(setup()).rejects.toThrow("exit");

      expect(readFileSync(bashrc, "utf-8")).toBe("A=1\n");
      expect(existsSync(join(home, ".dash-cli", "settings.json"))).toBe(false);
    });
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

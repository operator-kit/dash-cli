// Baseline for the shell functions that `dashcli --setup` installs. Each test
// runs a real shell that loads its own profile.
//
// On Linux and macOS every test gets its own home folder. Locally, run them in
// Docker (see shells.Dockerfile). Windows finds profiles through the user's real Documents
// folder, so there the tests overwrite real profiles, Dash settings and the
// system's PSModulePath. They only run when DASH_TEST_DISPOSABLE=1 says the machine
// can be thrown away.
import assert from "node:assert/strict";
import { execSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

const WINDOWS = process.platform === "win32";
const MACOS = process.platform === "darwin";
const UP = "\x1b[A";
const DOWN = "\x1b[B";
if (WINDOWS && process.env.DASH_TEST_DISPOSABLE !== "1") {
  throw new Error("These tests overwrite your PowerShell and Bash profiles. Use e2e/windows/vm.sh.");
}

const CLI = join(execSync("npm root -g", { encoding: "utf8" }).trim(), "@operatorkit", "dashcli", "dist", "index.js");

const bash = {
  setupArg: "bash",
  profile: ".bashrc",
  argv: (script) => ["/bin/bash", "-ic", script], // On macOS this is version 3.2
  pwdTo: (file) => `pwd > "${file}"`,
  pipe: (text, command) => `echo '${text}' | ${command}`,
  passThrough: "cat",
  define: (name) => `alias ${name}=ls`,
  original: "# my own settings\nMINE=1\n",
  unsafeFolder: "zz$(touch pwned)",
};
const powershell = {
  setupArg: "powershell",
  profile: ".config/powershell/Microsoft.PowerShell_profile.ps1",
  // Encoded, so that quotes in the script don't depend on command line parsing.
  argv: (script) => [
    "pwsh", "-NoLogo", "-OutputFormat", "Text",
    "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64"),
  ],
  pwdTo: (file) => `(Get-Location).Path | Set-Content -Encoding UTF8 "${file}"`,
  pipe: (text, command) => `'${text}' | ${command}`,
  passThrough: "Out-String",
  define: (name) => `function ${name} { Get-ChildItem }`,
  original: "# my own settings\n$MINE = 1\n",
  unsafeFolder: "zz$(ni pwned)",
};

if (WINDOWS) {
  // Act like a computer with SQL Server's tools, whose folder looks like one of
  // PowerShell 7's. Change the system's value too, because PowerShell 5.1 only adds
  // the user's own folder when both are the same.
  process.env.PSModulePath = [
    "C:\\Program Files\\WindowsPowerShell\\Modules",
    "C:\\Windows\\system32\\WindowsPowerShell\\v1.0\\Modules",
    "C:\\Program Files\\Microsoft SQL Server\\130\\Tools\\PowerShell\\Modules",
  ].join(";");
  execSync('setx PSModulePath "%PSModulePath%" /M');
}

const SHELLS = WINDOWS
  ? {
      "Windows PowerShell 5.1": {
        ...powershell,
        profile: "Documents/WindowsPowerShell/Microsoft.PowerShell_profile.ps1",
        argv: (script) => ["powershell.exe", ...powershell.argv(script).slice(1)],
      },
      "PowerShell 7": {
        ...powershell,
        profile: "Documents/PowerShell/Microsoft.PowerShell_profile.ps1",
        argv: (script) => ["pwsh.exe", ...powershell.argv(script).slice(1)],
      },
      "Git Bash": {
        ...bash,
        // What Git Bash sets for the programs it starts.
        env: { MSYSTEM: "MINGW64", PATH: `C:\\Program Files\\Git\\usr\\bin;${process.env.PATH}` },
        argv: (script) => ["C:\\Program Files\\Git\\bin\\bash.exe", "--login", "-ic", script],
        pwdTo: (file) => `cygpath -w "$(pwd)" > "${file.replace(/\\/g, "/")}"`,
      },
    }
  : {
      bash: { ...bash, env: { SHELL: "/bin/bash" } },
      zsh: {
        ...bash,
        profile: ".zshrc",
        env: { SHELL: MACOS ? "/bin/zsh" : "/usr/bin/zsh" },
        argv: (script) => ["zsh", "-ic", script],
      },
      "PowerShell 7": { ...powershell, env: { SHELL: "/bin/bash" } },
      // shells.Dockerfile creates this folder.
      ...(existsSync("/winprefix") && {
        "PowerShell 7, npm's Windows layout": {
          ...powershell,
          env: { SHELL: "/bin/bash", PATH: `/winprefix:${process.env.PATH}` },
        },
      }),
    };

// Starts a command in a pseudo-terminal. Linux has `script`. The macOS version
// only works from a terminal, so use Python there. Windows needs a native module,
// which vm.sh and CI put beside this file.
async function startInTerminal([file, ...args], { env, cwd }) {
  if (WINDOWS) {
    const { default: pty } = await import("node-pty");
    const terminal = pty.spawn(file, args, { env, cwd, cols: 100, rows: 40 });
    return {
      onData: (callback) => terminal.onData(callback),
      onExit: (callback) => terminal.onExit(callback),
      write: (text) => terminal.write(text),
      kill: () => terminal.kill(),
    };
  }
  if (MACOS) {
    return wrapChild(spawn("python3", ["-c", "import pty, sys; pty.spawn(sys.argv[1:])", file, ...args], { env, cwd }));
  }
  const quote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
  return wrapChild(spawn("script", ["-qec", [file, ...args].map(quote).join(" "), "/dev/null"], { env, cwd }));
}

function wrapChild(child) {
  return {
    onData: (callback) => child.stdout.on("data", (chunk) => callback(String(chunk))),
    onExit: (callback) => child.on("close", callback),
    write: (text) => child.stdin.write(text),
    kill: () => child.kill("SIGKILL"),
  };
}

for (const [name, shell] of Object.entries(SHELLS)) {
  describe(name, () => {
    let home, projects, profile, out, env;

    const cli = (args, input) =>
      spawnSync(process.execPath, [CLI, ...args], { env, input, encoding: "utf8", cwd: home });
    const setup = () => {
      const result = cli(["--setup", shell.setupArg, "--shortcut", "d"], `${projects}\n`);
      assert.equal(result.status, 0, result.stderr);
    };
    // Runs lines in a shell that has loaded the profile, as a terminal would.
    const run = (...lines) => {
      const [cmd, ...args] = shell.argv(lines.join("\n"));
      return spawnSync(cmd, args, { env, encoding: "utf8", cwd: home, timeout: 30_000 });
    };
    const clean = () => {
      const paths = WINDOWS
        ? [".dash-cli", "dash-projects", "pwd.txt", "pwned", ".bashrc", ".bashrc.bkp", ".bashrc.bkp1",
           ".bash_profile", "Documents/PowerShell", "Documents/WindowsPowerShell"].map((p) => join(home, p))
        : [home];
      for (const path of paths) rmSync(path, { recursive: true, force: true, maxRetries: 5 });
    };
    const finalDir = () => readFileSync(out, "utf8").replace(/^\ufeff/, "").trim();
    const shortcuts = () => JSON.parse(cli(["--", "list", "--json"]).stdout).shortcuts;
    const block = () => readFileSync(profile, "utf8").split("# Dash CLI:").length - 1;

    // Runs lines in a pseudo-terminal, sending each key once its text appears.
    const runTui = async (lines, steps) => {
      const terminal = await startInTerminal(shell.argv(lines.join("\n")), { env, cwd: home });
      await new Promise((resolve, reject) => {
        const pending = [...steps];
        let seen = "";
        const timer = setTimeout(() => {
          terminal.kill();
          reject(new Error(`Timed out waiting for ${JSON.stringify(pending[0])}:\n${seen}`));
        }, 30_000);
        terminal.onData((text) => {
          seen += text;
          if (pending.length && seen.includes(pending[0].see)) {
            seen = "";
            const { press } = pending.shift();
            setTimeout(() => terminal.write(press), 150);
          }
        });
        terminal.onExit(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    };

    beforeEach(() => {
      home = WINDOWS ? homedir() : realpathSync(mkdtempSync("/tmp/dash-shell-"));
      if (WINDOWS) clean();
      projects = join(home, "dash-projects");
      out = join(home, "pwd.txt");
      profile = join(home, shell.profile);
      // Some people have CI set in their own shell, which mustn't stop Dash drawing.
      env = { ...process.env, TERM: "xterm-256color", CI: "true", ...(WINDOWS ? {} : { HOME: home }), ...shell.env };
      for (const dir of ["alpha/.git", "beta/.git", "with space/.git"]) {
        mkdirSync(join(projects, dir), { recursive: true });
      }
      mkdirSync(dirname(profile), { recursive: true });
      writeFileSync(profile, shell.original);
    });
    afterEach(() => clean());

    describe("profile", () => {
      it("keeps existing content and backs it up", () => {
        setup();
        assert.ok(readFileSync(profile, "utf8").startsWith(shell.original));
        assert.equal(readFileSync(`${profile}.bkp`, "utf8"), shell.original);
      });

      it("replaces its block when setup runs again", () => {
        setup();
        setup();
        assert.equal(block(), 1);
        assert.ok(readFileSync(profile, "utf8").startsWith(shell.original));
      });

      it("keeps content added after the block", () => {
        setup();
        writeFileSync(profile, `${readFileSync(profile, "utf8")}# added later\n`);
        setup();
        assert.equal(block(), 1);
        assert.match(readFileSync(profile, "utf8"), /# added later/);
      });

      // Windows sets PSModulePath for every program, so Git Bash can look like PowerShell.
      it("is found when setup isn't told which shell to use", () => {
        const { stdout, stderr } = run(shell.pipe(projects, "dashcli --setup --shortcut d"));
        assert.equal(block(), 1, stdout + stderr);
      });

      // Each PowerShell version has its own profile folder, created on demand.
      const bothVersions = { skip: !(WINDOWS && name.includes("PowerShell")) };
      it("is found whichever PowerShell folders exist", bothVersions, () => {
        for (const folders of [[], ["PowerShell", "WindowsPowerShell"]]) {
          clean();
          mkdirSync(projects, { recursive: true });
          for (const folder of folders) mkdirSync(join(home, "Documents", folder), { recursive: true });
          run(shell.pipe(projects, "dashcli --setup --shortcut d"));
          assert.ok(existsSync(profile) && block() === 1, `folders: ${folders.join(", ") || "none"}`);
        }
      });

      it("is updated along with the other PowerShell version's", bothVersions, () => {
        setup();
        const folder = name.includes("5.1") ? "PowerShell" : "WindowsPowerShell";
        const other = join(home, "Documents", folder, "Microsoft.PowerShell_profile.ps1");
        mkdirSync(dirname(other), { recursive: true });
        writeFileSync(other, readFileSync(profile, "utf8").replace("function dashcli", "# old\nfunction dashcli"));
        // The .cmd avoids the function, which doesn't pass piped input on.
        run(shell.pipe(projects, "dashcli.cmd --setup --shortcut d"));
        assert.equal(block(), 1);
        assert.equal(readFileSync(other, "utf8"), readFileSync(profile, "utf8"));
      });

      it("removes only its block on uninstall", () => {
        setup();
        assert.equal(cli(["--uninstall", shell.setupArg]).status, 0);
        assert.equal(readFileSync(profile, "utf8").trim(), shell.original.trim());
      });
    });

    describe("commands", () => {
      beforeEach(setup);

      for (const command of ["dashcli", "d"]) {
        it(`${command} <trigger> changes the shell's directory`, () => {
          cli(["--", "add", "al", `cd "${join(projects, "alpha")}"`]);
          run(`${command} al`, shell.pwdTo(out));
          assert.equal(finalDir(), join(projects, "alpha"));
        });
      }

      it("runs chained shortcuts in order", () => {
        cli(["--", "add", "al", `cd "${join(projects, "alpha")}"`]);
        cli(["--", "add", "say", "echo ran-second"]);
        const { stdout } = run("d al say", shell.pwdTo(out));
        assert.equal(finalDir(), join(projects, "alpha"));
        assert.match(stdout, /ran-second/);
      });

      it("passes `--` and quoted arguments through", () => {
        run(`d -- add sp "cd '${join(projects, "with space")}'" --name "My Project"`);
        assert.deepEqual(
          shortcuts().map(({ trigger, name, command }) => ({ trigger, name, command })),
          [{ trigger: "sp", name: "My Project", command: [`cd '${join(projects, "with space")}'`] }]
        );
        run("d sp", shell.pwdTo(out));
        assert.equal(finalDir(), join(projects, "with space"));
      });

      // pnpm and Volta put launchers in a folder without node_modules.
      it("works when another package manager installed it", { skip: !WINDOWS || shell.setupArg !== "powershell" }, () => {
        const bin = join(projects, "other bin");
        mkdirSync(bin);
        writeFileSync(join(bin, "dashcli.cmd"), `@echo other-launcher 1>&2\r\n@node "${CLI}" %*\r\n`);
        writeFileSync(join(bin, "dashcli.ps1"), `throw "This launcher drops --"\n`);
        const { stderr, stdout } = run(
          `$env:PATH = "${bin};$env:PATH"`,
          `d -- add sp "cd '${join(projects, "with space")}'" --name "My Project"`,
          "d sp",
          shell.pwdTo(out)
        );
        assert.match(stderr + stdout, /other-launcher/);
        assert.equal(shortcuts()[0].name, "My Project");
        assert.equal(finalDir(), join(projects, "with space"));
      });

      it("stays put when the trigger doesn't exist", () => {
        const { stderr, stdout } = run("d missing", shell.pwdTo(out));
        assert.match(stderr + stdout, /Shortcut not found: missing/);
        assert.equal(finalDir(), home);
      });

      it("runs the rest of the line once", () => {
        cli(["--", "add", "al", `cd "${join(projects, "alpha")}"`]);
        const { stdout } = run("d al; echo next-command", shell.pwdTo(out));
        assert.equal(stdout.split("next-command").length - 1, 1);
        assert.equal(finalDir(), join(projects, "alpha"));
      });

      it("can be piped", () => {
        cli(["--", "add", "say", "echo hi"]);
        const { stdout } = run(`d -- list --json | ${shell.passThrough}`);
        assert.equal(stdout.split('"trigger"').length - 1, 1, stdout);
      });

      it("ignores commands left by a run outside the function", () => {
        cli(["--", "add", "say", "echo left-over"]);
        cli(["say"]);
        assert.doesNotMatch(run("d -- help").stdout, /left-over/);
      });

      it("removes the command file after use", () => {
        cli(["--", "add", "say", "echo hi"]);
        run("d say");
        assert.equal(existsSync(join(home, ".dash-cli", "last-command")), false);
      });
    });

    describe("choosing a shortcut", () => {
      const answer = (...replies) => cli(["--setup", shell.setupArg], `${[projects, ...replies].join("\n")}\n`);
      const opensWith = (command) => {
        cli(["--", "add", "al", `cd "${join(projects, "alpha")}"`]);
        rmSync(out, { force: true });
        run(`${command} al`, shell.pwdTo(out));
        return finalDir() === join(projects, "alpha");
      };

      // "dash" is a real program on many systems, so setup may ask to confirm.
      for (const [name, ...confirm] of [["p"], ["something"], ["my-dash2"], ["dash", "y"]]) {
        it(`can be ${name}`, () => {
          const result = answer(name, ...confirm);
          assert.equal(result.status, 0, result.stdout + result.stderr);
          assert.ok(opensWith(name));
          assert.ok(opensWith("dashcli"));
        });
      }

      it("can be left out", () => {
        assert.equal(answer("none").status, 0);
        assert.ok(opensWith("dashcli"));
        assert.ok(!opensWith("d"));
      });

      it("notices names the user's own profile defines", () => {
        writeFileSync(profile, `${shell.original}${shell.define("mine")}\n`);
        const { stdout } = answer("mine", "n", "p");
        assert.match(stdout, /already taken/);
        assert.ok(opensWith("p"));
      });

      it("refuses names the shell needs", () => {
        const { stdout } = answer("if", "cd", "p");
        assert.match(stdout, /special meaning/);
        assert.match(stdout, /Your shell needs that name/);
        assert.ok(opensWith("p"));
      });

      it("doesn't mistake the current shortcut for someone else's", () => {
        answer("something");
        assert.doesNotMatch(answer("something").stdout, /already taken/);
        assert.equal(block(), 1);
        assert.ok(opensWith("something"));
      });

      it("is asked for on first run, and works in the next terminal", async () => {
        await runTui(["dashcli"], [
          { see: "Where do you keep your projects?", press: `${projects}\r` },
          { see: "> d", press: DOWN },
          { see: "> Another name", press: "\r" },
          { see: "Type a name", press: "jump\r" },
        ]);
        await runTui(["jump", shell.pwdTo(out)], [
          { see: "with space", press: "b" },
          { see: "> beta", press: "\r" },
        ]);
        assert.equal(finalDir(), join(projects, "beta"));
      });

      it("explains an empty project list", async () => {
        const empty = join(projects, "nothing here");
        mkdirSync(empty);
        cli(["--setup", shell.setupArg, "--shortcut", "d"], `${empty}\n`);
        await runTui(["d"], [{ see: "No Git projects found", press: "\x1b" }]);
      });

      it("can be picked or turned down in the menu", async () => {
        const projectsQuestion = { see: "Where do you keep your projects?", press: `${projects}\r` };
        await runTui(["dashcli"], [projectsQuestion, { see: "> d", press: "\r" }]);
        assert.ok(opensWith("d"));
        await runTui(["d --setup"], [
          projectsQuestion,
          { see: "> d", press: UP },
          { see: "> No shortcut", press: "\r" },
        ]);
        assert.ok(opensWith("dashcli"));
        assert.ok(!opensWith("d"));
      });

      it("goes back to the menu from the name question", async () => {
        await runTui(["dashcli"], [
          { see: "Where do you keep your projects?", press: `${projects}\r` },
          { see: "> d", press: DOWN },
          { see: "> Another name", press: "\r" },
          { see: "Type a name", press: "\x1b" },
          { see: "> d", press: "\r" },
        ]);
        assert.ok(opensWith("d"));
      });

      it("asks before using a taken name from the menu", async () => {
        writeFileSync(profile, `${shell.original}${shell.define("mine")}\n`);
        await runTui(["dashcli"], [
          { see: "Where do you keep your projects?", press: `${projects}\r` },
          { see: "> d", press: DOWN },
          { see: "> Another name", press: "\r" },
          { see: "Type a name", press: "mine\r" },
          { see: "already taken", press: "" },
          { see: "> No", press: "\r" },
          { see: "Type a name", press: "jump\r" },
        ]);
        assert.ok(opensWith("jump"));
        assert.ok(!opensWith("mine"));
      });

      it("changes nothing when the menu is cancelled", async () => {
        await runTui(["dashcli"], [
          { see: "Where do you keep your projects?", press: `${projects}\r` },
          { see: "> d", press: "\x1b" },
        ]);
        assert.equal(readFileSync(profile, "utf8"), shell.original);
        assert.equal(existsSync(join(home, ".dash-cli", "settings.json")), false);
      });

      it("can be changed from a shell that has Dash loaded", async () => {
        answer("p");
        await runTui(["p --setup"], [
          { see: "Where do you keep your projects?", press: "\r" },
          { see: "> p", press: DOWN },
          { see: "> d", press: DOWN },
          { see: "> Another name", press: "\r" },
          { see: "Type a name", press: "jump\r" },
        ]);
        assert.equal(block(), 1);
        assert.ok(opensWith("jump"));
        assert.ok(!opensWith("p"));
      });

      it("explains why nothing happened before the shell is reloaded", () => {
        answer("p");
        cli(["--", "add", "al", `cd "${join(projects, "alpha")}"`]);
        assert.match(cli(["al"]).stderr, /Open a new terminal/);
        assert.doesNotMatch(run("p al").stderr, /Open a new terminal/);
      });
    });

    describe("project picker", () => {
      beforeEach(setup);

      it("changes directory to the chosen project", async () => {
        await runTui(["d", shell.pwdTo(out)], [
          { see: "with space", press: "b" },
          { see: "> beta", press: "\r" },
        ]);
        assert.equal(finalDir(), join(projects, "beta"));
      });

      for (const [folder, key] of [["it's mine", "'"], ["Café", "f"], [shell.unsafeFolder, "z"]]) {
        it(`opens a folder named ${folder}`, async () => {
          mkdirSync(join(projects, folder, ".git"), { recursive: true });
          await runTui(["d", shell.pwdTo(out)], [
            { see: "with space", press: key },
            { see: `> ${folder.slice(0, 2)}`, press: "\r" },
          ]);
          assert.equal(finalDir(), join(projects, folder));
          assert.equal(existsSync(join(home, "pwned")), false);
        });
      }

      // Only WSL can open folders on the Windows drive, using either kind of path.
      it("opens projects on the Windows drive", { skip: !process.env.WSL_DISTRO_NAME }, async () => {
        const folder = mkdtempSync("/mnt/c/Users/Public/dash projects-");
        try {
          mkdirSync(join(folder, "Café", ".git"), { recursive: true });
          const windowsPath = execSync(`wslpath -w '${folder}'`, { encoding: "utf8" }).trim();
          assert.match(windowsPath, /^C:\\/);
          const { status, stdout } = cli(["--setup", shell.setupArg, "--shortcut", "d"], `${windowsPath}\n`);
          assert.equal(status, 0, stdout);
          await runTui(["d", shell.pwdTo(out)], [{ see: "Café", press: "\r" }]);
          assert.equal(finalDir(), join(folder, "Café"));
        } finally {
          rmSync(folder, { recursive: true, force: true });
        }
      });

      it("stays put when cancelled", async () => {
        await runTui(["d", shell.pwdTo(out)], [{ see: "with space", press: "\x1b" }]);
        assert.equal(finalDir(), home);
      });
    });
  });
}

// Baseline for the shell functions that `dash-cli --setup` installs. Each test
// runs a real shell that loads its own profile. Runs only inside Docker, see
// shells.Dockerfile.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

const ORIGINAL_PROFILE = "# my own settings\nMINE=1\n";

const SHELLS = {
  bash: {
    setupArg: "bash",
    profile: ".bashrc",
    env: { SHELL: "/bin/bash" },
    argv: (script) => ["bash", "-ic", script],
    pwdTo: (file) => `pwd > ${file}`,
    original: ORIGINAL_PROFILE,
  },
  zsh: {
    setupArg: "bash",
    profile: ".zshrc",
    env: { SHELL: "/usr/bin/zsh" },
    argv: (script) => ["zsh", "-ic", script],
    pwdTo: (file) => `pwd > ${file}`,
    original: ORIGINAL_PROFILE,
  },
  powershell: {
    setupArg: "powershell",
    profile: ".config/powershell/Microsoft.PowerShell_profile.ps1",
    env: { SHELL: "/bin/bash", PATH: `/winprefix:${process.env.PATH}` },
    argv: (script) => ["pwsh", "-NoLogo", "-Command", script],
    pwdTo: (file) => `(Get-Location).Path | Set-Content ${file}`,
    original: "# my own settings\n$MINE = 1\n",
  },
};

for (const [name, shell] of Object.entries(SHELLS)) {
  describe(name, () => {
    let home, projects, profile, out, env;

    const cli = (args, input) =>
      spawnSync("dash-cli", args, { env, input, encoding: "utf8", cwd: home });
    const setup = () => {
      const result = cli(["--setup", shell.setupArg, "--alias"], `${projects}\n`);
      assert.equal(result.status, 0, result.stderr);
    };
    // Runs lines in a shell that has loaded the profile, as a terminal would.
    const run = (...lines) => {
      const [cmd, ...args] = shell.argv(lines.join("\n"));
      return spawnSync(cmd, args, { env, encoding: "utf8", cwd: home, timeout: 30_000 });
    };
    const finalDir = () => readFileSync(out, "utf8").trim();
    const shortcuts = () => JSON.parse(cli(["--", "list", "--json"]).stdout).shortcuts;
    const block = () => readFileSync(profile, "utf8").split("# Dash CLI:").length - 1;

    // Runs lines in a pseudo-terminal, sending each key once its text appears.
    const runTui = (lines, steps) =>
      new Promise((resolve, reject) => {
        const quote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
        const command = shell.argv(lines.join("\n")).map(quote).join(" ");
        const child = spawn("script", ["-qec", command, "/dev/null"], { env, cwd: home });
        const pending = [...steps];
        let seen = "";
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          reject(new Error(`Timed out waiting for ${JSON.stringify(pending[0])}:\n${seen}`));
        }, 30_000);
        child.stdout.on("data", (chunk) => {
          seen += chunk;
          if (pending.length && seen.includes(pending[0].see)) {
            seen = "";
            const { press } = pending.shift();
            setTimeout(() => child.stdin.write(press), 150);
          }
        });
        child.on("close", () => {
          clearTimeout(timer);
          resolve();
        });
      });

    beforeEach(() => {
      home = mkdtempSync("/tmp/dash-shell-");
      projects = join(home, "projects");
      out = join(home, "pwd.txt");
      profile = join(home, shell.profile);
      env = { ...process.env, HOME: home, TERM: "xterm-256color", ...shell.env };
      for (const dir of ["alpha/.git", "beta/.git", "with space/.git"]) {
        mkdirSync(join(projects, dir), { recursive: true });
      }
      mkdirSync(dirname(profile), { recursive: true });
      writeFileSync(profile, shell.original);
    });
    afterEach(() => rmSync(home, { recursive: true, force: true }));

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

      it("removes only its block on uninstall", () => {
        setup();
        assert.equal(cli(["--uninstall", shell.setupArg]).status, 0);
        assert.equal(readFileSync(profile, "utf8").trim(), shell.original.trim());
      });
    });

    describe("commands", () => {
      beforeEach(setup);

      for (const command of ["dash", "d"]) {
        it(`${command} <trigger> changes the shell's directory`, () => {
          cli(["--", "add", "al", `cd "${projects}/alpha"`]);
          run(`${command} al`, shell.pwdTo(out));
          assert.equal(finalDir(), join(projects, "alpha"));
        });
      }

      it("runs chained shortcuts in order", () => {
        cli(["--", "add", "al", `cd "${projects}/alpha"`]);
        cli(["--", "add", "say", "echo ran-second"]);
        const { stdout } = run("d al say", shell.pwdTo(out));
        assert.equal(finalDir(), join(projects, "alpha"));
        assert.match(stdout, /ran-second/);
      });

      it("passes `--` and quoted arguments through", () => {
        run(`d -- add sp "cd '${projects}/with space'" --name "My Project"`);
        assert.deepEqual(
          shortcuts().map(({ trigger, name, command }) => ({ trigger, name, command })),
          [{ trigger: "sp", name: "My Project", command: [`cd '${projects}/with space'`] }]
        );
        run("d sp", shell.pwdTo(out));
        assert.equal(finalDir(), join(projects, "with space"));
      });

      it("stays put when the trigger doesn't exist", () => {
        const { stderr, stdout } = run("d missing", shell.pwdTo(out));
        assert.match(stderr + stdout, /Shortcut not found: missing/);
        assert.equal(finalDir(), home);
      });

      it("removes the command file after use", () => {
        cli(["--", "add", "say", "echo hi"]);
        run("d say");
        assert.equal(existsSync(join(home, ".dash-cli", "last-command")), false);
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

      it("stays put when cancelled", async () => {
        await runTui(["d", shell.pwdTo(out)], [{ see: "with space", press: "\x1b" }]);
        assert.equal(finalDir(), home);
      });
    });

    // Wanted behaviour that doesn't hold yet. Remove `todo` with each fix.
    describe("known issues", () => {
      beforeEach(setup);

      it("runs the rest of the line once", { todo: name === "powershell" && "runs twice" }, () => {
        cli(["--", "add", "al", `cd "${projects}/alpha"`]);
        const { stdout } = run("d al; echo next-command");
        assert.equal(stdout.split("next-command").length - 1, 1);
      });

      it("ignores commands left by a run outside the function", { todo: "replayed" }, () => {
        cli(["--", "add", "say", "echo left-over"]);
        cli(["say"]);
        assert.doesNotMatch(run("d -- help").stdout, /left-over/);
      });

      it("doesn't run code in a folder's name", { todo: "executed" }, async () => {
        mkdirSync(join(projects, "zz$(touch pwned)", ".git"), { recursive: true });
        await runTui(["d", shell.pwdTo(out)], [
          { see: "with space", press: "z" },
          { see: "> zz", press: "\r" },
        ]);
        assert.equal(existsSync(join(home, "pwned")), false);
      });
    });
  });
}

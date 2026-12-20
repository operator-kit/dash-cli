import { spawnSync } from "node:child_process";
import type { ValidationResult } from "./types.js";

/** The command that npm installs. The shell function wraps it. */
export const FULL_COMMAND = "dashcli";
export const DEFAULT_SHORTCUT = "d";

export type ShellProgram = "bash" | "zsh" | "pwsh" | "powershell.exe";

export interface ExistingCommand {
  description: string;
  /** The shell itself depends on this name, so it can't be replaced. */
  essential: boolean;
}

// Words that shells treat as syntax, and commands that the Dash function uses.
// An alias for one of these would break the user's shell or Dash itself.
const RESERVED = new Set(
  `begin break case catch class continue coproc data do done elif else elseif end enum esac exit fi filter finally
  for foreach from function if in local node param process return rm select switch then throw time trap try until
  using while`.split(/\s+/)
);

/**
 * Checks that a name works as a command in every supported shell.
 */
export function validateCommandName(name: string): ValidationResult {
  if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(name)) {
    return { valid: false, error: "Use letters, numbers, - or _, starting with a letter." };
  }
  if (RESERVED.has(name.toLowerCase())) {
    return { valid: false, error: `"${name}" has a special meaning in the shell. Choose another name.` };
  }
  return { valid: true };
}

/** What earlier versions called their shell function. */
const OLD_FUNCTIONS = new Set(["dash", "dash-cli"]);

const OUTPUT_START = "__dash_cli_output__";

/**
 * Looks a name up in the user's own shell, with their profile loaded, so that
 * aliases and functions are found as well as programs. Returns null if the name is
 * free, already belongs to Dash, or can't be checked.
 */
export function findExistingCommand(name: string, program: ShellProgram): ExistingCommand | null {
  if (!validateCommandName(name).valid) return null;
  // Outside Git Bash, `bash` on Windows may be missing or start WSL instead.
  if (program === "bash" && process.platform === "win32" && !process.env.MSYSTEM) return null;

  const isPowerShell = program === "pwsh" || program === "powershell.exe";
  const args = isPowerShell
    ? ["-NoLogo", "-NonInteractive", "-OutputFormat", "Text", "-EncodedCommand", encodePowerShell(`
        $PSModuleAutoLoadingPreference = "None"  # Searching every module is slow
        "${OUTPUT_START}"
        Get-Command -Name ${name} -All -ErrorAction SilentlyContinue | ForEach-Object {
          $definition = if ($_.CommandType -eq "Function") { "" } else { $_.Definition }
          "$($_.CommandType)|$definition|$($_.Options)"
        }`)]
    : ["-ic", `echo ${OUTPUT_START}; type -a ${name}`];

  const result = spawnSync(program, args, {
    encoding: "utf-8",
    env: { ...process.env, LC_ALL: "C" },
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 8000,
    killSignal: "SIGKILL", // Interactive shells ignore SIGTERM
    windowsHide: true,
    // An interactive shell would otherwise take over this terminal.
    ...(process.platform === "win32" ? {} : { detached: true }),
  });
  const output = result.stdout?.split(OUTPUT_START)[1];
  if (!output) return null;

  const lines = output.split(/\r?\n/).filter(Boolean);
  return isPowerShell ? parsePowerShell(name, lines) : parseBash(name, lines);
}

function encodePowerShell(script: string): string {
  return Buffer.from(script, "utf16le").toString("base64");
}

function parseBash(name: string, lines: string[]): ExistingCommand | null {
  const found = lines.find((line) => {
    if (!line.startsWith(`${name} is `)) return false;
    const isDashAlias = /(aliased to .|alias for )dash(-?cli)?\b/.test(line);
    const isOldDashFunction = OLD_FUNCTIONS.has(name) && / is a (shell )?function/.test(line);
    return !isDashAlias && !isOldDashFunction;
  });
  if (!found) return null;

  return { description: found, essential: /shell (builtin|keyword)|reserved word/.test(found) };
}

function parsePowerShell(name: string, lines: string[]): ExistingCommand | null {
  for (const line of lines) {
    const [type, definition = "", options = ""] = line.split("|");
    const isDashAlias = type === "Alias" && /^dash(-?cli)?$/.test(definition);
    const isOldDashFunction = type === "Function" && OLD_FUNCTIONS.has(name);
    if (isDashAlias || isOldDashFunction) continue;

    return {
      description: definition ? `${name} is ${definition}` : `${name} is a ${type.toLowerCase()}`,
      // PowerShell refuses to replace these, and would print an error every time it starts.
      essential: /AllScope|ReadOnly|Constant/.test(options),
    };
  }
  return null;
}

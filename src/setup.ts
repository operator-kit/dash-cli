import { existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname, resolve } from "node:path";
import { homedir } from "node:os";
import {
  DEFAULT_SHORTCUT,
  FULL_COMMAND,
  findExistingCommand,
  validateCommandName,
  type ShellProgram,
} from "./command-name.js";
import { getCommandFile } from "./history.js";
import { Prompt, PromptClosedError } from "./prompt.js";
import type { MenuItem } from "./components/Menu.js";
import { askText, canShowMenu, showMenu } from "./menu.js";
import { toNativePath } from "./scanner.js";
import { loadSettings, saveSettings } from "./settings.js";

const COMMAND_FILE = getCommandFile();

// Convert Windows path to Git Bash format: C:\Users\foo -> /c/Users/foo
const toBashPath = (p: string) =>
  p.replace(/^([a-zA-Z]):/, (_, drive: string) => `/${drive.toLowerCase()}`).replace(/\\/g, "/");

/**
 * Create a backup of a file before modifying it.
 * Uses .bkp, .bkp1, .bkp2, etc. to find an unused filename.
 */
function backupFile(filePath: string): string | null {
  if (!existsSync(filePath)) {
    return null;
  }

  // Try .bkp first, then .bkp1, .bkp2, etc.
  let backupPath = `${filePath}.bkp`;
  let counter = 1;

  while (existsSync(backupPath)) {
    backupPath = `${filePath}.bkp${counter}`;
    counter++;
  }

  copyFileSync(filePath, backupPath);
  return backupPath;
}

/**
 * Resolve a typed path, accepting ~ for the home folder
 */
function resolveTypedPath(typed: string): string {
  return resolve(toNativePath(typed.replace(/^~(?=$|[\\/])/, homedir())));
}

/**
 * Ask for the projects folder until an existing one is given
 */
async function askForProjectsDir(prompt: Prompt, savedPath: string): Promise<string> {
  const defaultPath = savedPath || process.cwd();
  console.log("Where do you keep your projects?");
  console.log(savedPath ? `Leave empty to keep ${savedPath}` : `Leave empty to use ${defaultPath} (current folder)`);

  while (true) {
    const path = resolveTypedPath((await prompt.ask()) || defaultPath);
    if (existsSync(path)) return path;
    console.log(`That folder doesn't exist: ${path}`);
  }
}

/**
 * Check a typed shortcut name, asking first if another command already uses it
 */
async function acceptShortcutName(
  name: string,
  program: ShellProgram,
  confirm: (question: string) => Promise<boolean>
): Promise<boolean> {
  const { valid, error } = validateCommandName(name);
  if (!valid) {
    console.log(error);
    return false;
  }

  const existing = findExistingCommand(name, program);
  if (!existing) return true;
  if (existing.essential) {
    console.log(`Your shell needs that name (${existing.description}). Choose another one.`);
    return false;
  }
  console.log(`That name is already taken on this computer: ${existing.description}`);
  console.log("This only changes what happens when you type it. Scripts aren't affected.");
  return confirm(`Use ${name} anyway?`);
}

/**
 * Choose from a menu which command should open Dash, next to the full command.
 * `current` is undefined before the first setup. Returns null for no shortcut.
 */
async function chooseShortcut(current: string | null | undefined, program: ShellProgram): Promise<string | null> {
  const OTHER = Symbol("other");
  const items: MenuItem<string | null | typeof OTHER>[] = [
    ...(current && current !== DEFAULT_SHORTCUT ? [{ label: current, hint: "Keep your current shortcut", value: current }] : []),
    {
      label: DEFAULT_SHORTCUT,
      hint: current === DEFAULT_SHORTCUT ? "Keep your current shortcut" : "Quick to type",
      value: DEFAULT_SHORTCUT,
    },
    { label: "Another name", hint: "Type your own, such as p or dash", value: OTHER },
    { label: "No shortcut", hint: `Only use ${FULL_COMMAND}`, value: null },
  ];
  const initialIndex = current === null ? items.length - 1 : 0;

  const confirm = (question: string) => showMenu(question, [
    { label: "No", hint: "Choose something else", value: false },
    { label: "Yes", hint: "Use it for Dash", value: true },
  ]);

  while (true) {
    console.log();
    const choice = await showMenu("What would you like to type to open Dash?", items, initialIndex);
    if (choice !== OTHER) {
      const shortcut = choice as string | null;
      if (shortcut === null || shortcut === current) return shortcut;
      if (await acceptShortcutName(shortcut, program, confirm)) return shortcut;
      continue;
    }

    let name: string;
    while ((name = await askText("Type a name, such as p or dash:"))) {
      if (name === FULL_COMMAND) return null;
      if (await acceptShortcutName(name, program, confirm)) return name;
    }
  }
}

/**
 * The same question for piped input, which can't use a menu
 */
async function askForShortcut(prompt: Prompt, current: string | null, program: ShellProgram): Promise<string | null> {
  console.log("\nWhat would you like to type to open Dash?");
  console.log(`(Type a name, or none to only use ${FULL_COMMAND}. Leave empty for ${current ?? "none"}.)`);

  while (true) {
    const name = (await prompt.ask()) || current || "none";
    if (name === "none" || name === FULL_COMMAND) return null;
    if (await acceptShortcutName(name, program, (question) => prompt.confirm(question))) return name;
    console.log("Choose another name:");
  }
}

// Shell wrapper scripts
function getBashWrapper(shortcut: string | null): string {
  let wrapper = `
# Dash CLI: Navigate to projects
dashcli() {
    DASH_CLI_SHELL=1 command dashcli "$@"
    local cmd_file="${toBashPath(COMMAND_FILE)}"
    if [ -f "$cmd_file" ]; then
        . "$cmd_file"
        rm -f "$cmd_file"
    fi
}
`;
  if (shortcut) {
    wrapper += `alias ${shortcut}=dashcli
`;
  }
  return wrapper;
}

function getPowerShellWrapper(shortcut: string | null): string {
  const cmdFile = COMMAND_FILE.replace(/\\/g, "\\\\");
  // Build PowerShell script - use regular string to avoid template literal backtick issues
  const lines = [
    "",
    "# Dash CLI: Navigate to projects",
    "function dashcli {",
    // PowerShell drops `--` from a function's arguments, so read them from the
    // typed line instead. Parsing it finds where this command ends, so `;` and `|`
    // aren't included, and works whatever name the function was called by.
    '    $rawArgs = ""',
    "    $dashLine = ([string]$MyInvocation.Line).Substring([Math]::Max(0, $MyInvocation.OffsetInLine - 1))",
    "    $dashAst = [System.Management.Automation.Language.Parser]::ParseInput($dashLine, [ref]$null, [ref]$null).Find({ $args[0] -is [System.Management.Automation.Language.CommandAst] }, $true)",
    "    if ($dashAst -and $dashAst.CommandElements.Count -gt 1) {",
    "        $dashStart = $dashAst.CommandElements[1].Extent.StartOffset",
    "        $dashEnd = $dashAst.CommandElements[$dashAst.CommandElements.Count - 1].Extent.EndOffset",
    "        $rawArgs = $dashLine.Substring($dashStart, $dashEnd - $dashStart)",
    "    }",
    '    $exe = if ($IsWindows -or $PSVersionTable.PSVersion -lt "6.0") { ".exe" } else { "" }',
    "    $cmdSource = (Get-Command dashcli -CommandType Application, ExternalScript | Select-Object -First 1).Source",
    "    $npmPrefix = Split-Path $cmdSource",
    '    $scriptPath = Join-Path $npmPrefix "node_modules\\@operatorkit\\dashcli\\dist\\index.js"',
    '    $env:DASH_CLI_SHELL = "1"',
    "    if ($rawArgs -and (Test-Path -LiteralPath $scriptPath)) {",
    '        Invoke-Expression "node$exe `"$scriptPath`" $rawArgs"',
    "    } elseif ($rawArgs) {",
    // Other package managers and systems keep the script elsewhere. Avoid their
    // .ps1 launchers, which drop `--`.
    "        $cmdSource = (Get-Command dashcli -CommandType Application | Select-Object -First 1).Source",
    '        Invoke-Expression "& `"$cmdSource`" $rawArgs"',
    "    } else {",
    "        & $cmdSource",
    "    }",
    `    $cmdFile = "${cmdFile}"`,
    "    if (Test-Path $cmdFile) {",
    // Windows PowerShell 5.1 would otherwise misread names like "Café".
    "        $commands = Get-Content $cmdFile -Raw -Encoding UTF8",
    "        if ($commands) { Invoke-Expression $commands }",
    "        Remove-Item $cmdFile -Force -ErrorAction SilentlyContinue",
    "    }",
    "}",
  ];
  let wrapper = lines.join("\n");
  if (shortcut) {
    wrapper += `\nSet-Alias -Name ${shortcut} -Value dashcli\n`;
  }
  return wrapper;
}

type Shell = "bash" | "powershell";

function detectShell(): Shell {
  const shell = process.env.SHELL || "";
  const psModulePath = process.env.PSModulePath;

  // Windows sets PSModulePath for every program, so check for Git Bash first.
  if (process.platform === "win32" && process.env.MSYSTEM) {
    return "bash";
  }
  if (psModulePath) {
    return "powershell";
  }
  if (shell.includes("bash") || shell.includes("zsh")) {
    return "bash";
  }

  // Default based on platform
  return process.platform === "win32" ? "powershell" : "bash";
}

function getBashConfigFile(): string {
  const home = homedir();
  const shell = process.env.SHELL || "";

  // Check if using zsh
  if (shell.includes("zsh")) {
    const zshrc = join(home, ".zshrc");
    if (existsSync(zshrc)) {
      return zshrc;
    }
    // Create .zshrc if it doesn't exist
    return zshrc;
  }

  // Prefer .bashrc, fall back to .bash_profile
  const bashrc = join(home, ".bashrc");
  const bashProfile = join(home, ".bash_profile");

  if (existsSync(bashrc)) {
    return bashrc;
  }
  if (existsSync(bashProfile)) {
    return bashProfile;
  }

  // Create .bashrc if neither exists
  return bashrc;
}

function uniquePaths(paths: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const path of paths) {
    const key = process.platform === "win32" ? path.toLowerCase() : path;
    if (!seen.has(key)) {
      seen.add(key);
      result.push(path);
    }
  }

  return result;
}

let windowsDocumentsDir: string | undefined;

// Starting PowerShell is slow, so only ask once.
function getWindowsDocumentsDir(): string {
  return (windowsDocumentsDir ??= readWindowsDocumentsDir());
}

function readWindowsDocumentsDir(): string {
  try {
    const output = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-Command", "[Environment]::GetFolderPath('MyDocuments')"],
      { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true }
    ).trim();

    return output || join(homedir(), "Documents");
  } catch {
    return join(homedir(), "Documents");
  }
}

function getPowerShellDocumentsDirs(): string[] {
  if (process.env.DASH_CLI_DOCUMENTS_DIR) {
    return [resolve(process.env.DASH_CLI_DOCUMENTS_DIR)];
  }

  const docsDir = process.platform === "win32" ? getWindowsDocumentsDir() : join(homedir(), "Documents");
  return uniquePaths([docsDir, join(homedir(), "Documents")]);
}

function getPowerShellProfileCandidates(): string[] {
  if (process.platform !== "win32") {
    return [join(homedir(), ".config", "powershell", "Microsoft.PowerShell_profile.ps1")];
  }

  return uniquePaths(getPowerShellDocumentsDirs().flatMap(getProfilesIn));
}

function getProfilesIn(docsDir: string): string[] {
  return [
    join(docsDir, "PowerShell", "Microsoft.PowerShell_profile.ps1"),
    join(docsDir, "WindowsPowerShell", "Microsoft.PowerShell_profile.ps1"),
  ];
}

/**
 * Windows PowerShell 5.1 and PowerShell 7 use different profile folders. Each adds
 * its own module folders to PSModulePath, which shows which one started us.
 */
export function getCallingPowerShellFolder(
  modulePath = process.env.PSModulePath ?? "",
  programFiles = process.env.ProgramFiles ?? "C:\\Program Files"
): "PowerShell" | "WindowsPowerShell" | null {
  // Each version puts its own folders first, ahead of any that were already there.
  for (const entry of modulePath.split(";")) {
    const path = entry.toLowerCase().replace(/[\\/]+$/, "");
    const shared = path.startsWith(programFiles.toLowerCase());
    // Program Files always has a WindowsPowerShell entry, and other software, such
    // as SQL Server, adds folders that end in PowerShell\Modules.
    if (shared && path !== `${programFiles.toLowerCase()}\\powershell\\modules`) continue;
    if (path.endsWith("\\windowspowershell\\modules")) return "WindowsPowerShell";
    if (path.endsWith("\\powershell\\modules")) return "PowerShell";
  }
  return null;
}

function getPowerShellProfilesWithDash(): string[] {
  return getPowerShellProfileCandidates().filter((profilePath) => {
    return existsSync(profilePath) && readFileSync(profilePath, "utf-8").includes("# Dash CLI:");
  });
}

function getPowerShellProfile(): string {
  if (process.platform !== "win32") {
    return getPowerShellProfileCandidates()[0];
  }

  const callingFolder = getCallingPowerShellFolder();
  if (callingFolder) {
    return join(getPowerShellDocumentsDirs()[0], callingFolder, "Microsoft.PowerShell_profile.ps1");
  }

  const existingDashProfile = getPowerShellProfilesWithDash()[0];
  if (existingDashProfile) {
    return existingDashProfile;
  }

  for (const docsDir of getPowerShellDocumentsDirs()) {
    const psCore = join(docsDir, "PowerShell", "Microsoft.PowerShell_profile.ps1");
    const psWindows = join(docsDir, "WindowsPowerShell", "Microsoft.PowerShell_profile.ps1");

    if (existsSync(dirname(psCore))) {
      return psCore;
    }
    if (existsSync(dirname(psWindows))) {
      return psWindows;
    }
  }

  return join(getPowerShellDocumentsDirs()[0], "WindowsPowerShell", "Microsoft.PowerShell_profile.ps1");
}

function parseShellArg(shellArg: string | undefined, usage: string): Shell {
  if (shellArg === "bash") {
    return "bash";
  }
  if (shellArg === "powershell" || shellArg === "pwsh") {
    return "powershell";
  }
  if (shellArg) {
    console.error(`Unknown shell: ${shellArg}`);
    console.error(usage);
    process.exit(1);
  }

  const shell = detectShell();
  console.log(`Detected shell: ${shell}`);
  return shell;
}

// Matches the line after the function. Earlier versions called the function `dash`,
// then `dash-cli`.
const SHORTCUT_LINE = /^\s*(?:alias ([\w-]+)=|Set-Alias -Name ([\w-]+) -Value )dash(?:-?cli)?\s*$/;
const OLD_FUNCTION = /^(?:dash\(\)|function dash) \{/m;

/**
 * Find the shortcut that an earlier setup added. Returns undefined if Dash isn't
 * set up in any of these files, or null if it was set up without a shortcut.
 */
function findCurrentShortcut(configFiles: string[]): string | null | undefined {
  let current: string | null | undefined;
  for (const file of configFiles) {
    const block = existsSync(file) ? readFileSync(file, "utf-8").split("# Dash CLI:")[1] : undefined;
    if (block === undefined) continue;

    const match = block.split("\n").map((line) => line.match(SHORTCUT_LINE)).find(Boolean);
    const shortcut = match ? match[1] ?? match[2] : OLD_FUNCTION.test(block) ? "dash" : null;
    if (shortcut) return shortcut;
    current = null;
  }
  return current;
}

function removeExistingConfig(content: string): string {
  // Remove existing Dash CLI block (from marker to end of function + optional alias)
  const marker = "# Dash CLI:";
  const markerIndex = content.indexOf(marker);
  if (markerIndex === -1) return content;

  const lines = content.split("\n");
  const result: string[] = [];
  let inBlock = false;
  let braceDepth = 0;
  let skipNextAlias = false;

  for (const line of lines) {
    if (line.includes(marker)) {
      inBlock = true;
      braceDepth = 0;
      continue;
    }

    if (inBlock) {
      // Count braces to find end of function
      for (const char of line) {
        if (char === "{") braceDepth++;
        if (char === "}") braceDepth--;
      }

      // Function ended when we return to 0 depth after going positive
      if (braceDepth <= 0 && line.includes("}")) {
        inBlock = false;
        skipNextAlias = true;
        continue;
      }
      continue;
    }

    // Skip alias line right after function
    if (skipNextAlias) {
      skipNextAlias = false;
      if (SHORTCUT_LINE.test(line)) {
        continue;
      }
    }

    result.push(line);
  }

  return result.join("\n");
}

function setupBash(shortcut: string | null): void {
  const configFile = getBashConfigFile();
  const bashConfigFile = toBashPath(configFile);
  let isUpdate = false;

  // Backup the file before modifying
  const backupPath = backupFile(configFile);
  if (backupPath) {
    console.log(`  Backup created: ${toBashPath(backupPath)}`);
  }

  // Remove existing config if present
  if (existsSync(configFile)) {
    let content = readFileSync(configFile, "utf-8");
    if (content.includes("# Dash CLI:")) {
      content = removeExistingConfig(content);
      writeFileSync(configFile, content);
      isUpdate = true;
    }
  }

  // Append wrapper
  appendFileSync(configFile, getBashWrapper(shortcut));
  console.log(`✓ ${isUpdate ? "Updated" : "Added to"} ${bashConfigFile}`);
}

function setupPowerShell(shortcut: string | null): void {
  // Also update the other PowerShell version if it was set up before.
  for (const profilePath of uniquePaths([getPowerShellProfile(), ...getPowerShellProfilesWithDash()])) {
    writePowerShellProfile(profilePath, shortcut);
  }
}

function writePowerShellProfile(profilePath: string, shortcut: string | null): void {
  let isUpdate = false;

  // Ensure directory exists
  const profileDir = dirname(profilePath);
  if (!existsSync(profileDir)) {
    mkdirSync(profileDir, { recursive: true });
  }

  // Backup the file before modifying
  const backupPath = backupFile(profilePath);
  if (backupPath) {
    console.log(`  Backup created: ${backupPath}`);
  }

  // Remove existing config if present
  if (existsSync(profilePath)) {
    let content = readFileSync(profilePath, "utf-8");
    if (content.includes("# Dash CLI:")) {
      content = removeExistingConfig(content);
      writeFileSync(profilePath, content);
      isUpdate = true;
    }
  }

  // Append wrapper
  appendFileSync(profilePath, getPowerShellWrapper(shortcut));
  console.log(`✓ ${isUpdate ? "Updated" : "Added to"} ${profilePath}`);
}

function uninstallBash(): void {
  const configFile = getBashConfigFile();
  const bashConfigFile = toBashPath(configFile);

  if (!existsSync(configFile)) {
    console.log(`No Bash config found at ${bashConfigFile}.`);
    console.log("Nothing to remove.");
    return;
  }

  const content = readFileSync(configFile, "utf-8");
  if (!content.includes("# Dash CLI:")) {
    console.log(`No Dash CLI shell integration found in ${bashConfigFile}.`);
    console.log("Nothing to remove.");
    return;
  }

  const backupPath = backupFile(configFile);
  if (backupPath) {
    console.log(`  Backup created: ${toBashPath(backupPath)}`);
  }

  writeFileSync(configFile, removeExistingConfig(content));
  console.log(`✓ Removed Dash CLI shell integration from ${bashConfigFile}`);
  console.log(`\n  Reload with: source ${bashConfigFile}`);
  console.log("  Or restart your terminal.");
}

function uninstallPowerShell(): void {
  const profilesWithDash = getPowerShellProfilesWithDash();

  if (profilesWithDash.length === 0) {
    console.log("No Dash CLI shell integration found in PowerShell profiles.");
    console.log("Nothing to remove.");
    return;
  }

  for (const profilePath of profilesWithDash) {
    const content = readFileSync(profilePath, "utf-8");

    const backupPath = backupFile(profilePath);
    if (backupPath) {
      console.log(`  Backup created: ${backupPath}`);
    }

    writeFileSync(profilePath, removeExistingConfig(content));
    console.log(`✓ Removed Dash CLI shell integration from ${profilePath}`);
  }
  console.log("\n  Reload with: . $PROFILE");
  console.log("  Or restart PowerShell.");
}

const SETUP_USAGE = `Usage: ${FULL_COMMAND} --setup [bash|powershell] [--shortcut <name> | --no-shortcut]`;

/** undefined means that setup should ask. */
type ShortcutOption = string | null | undefined;

function parseSetupArgs(args: string[]): { shellArg?: string; shortcut: ShortcutOption } {
  const fail = (message: string): never => {
    console.error(message);
    console.error(SETUP_USAGE);
    process.exit(1);
  };

  let shellArg: string | undefined;
  let shortcut: ShortcutOption;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--alias") {
      shortcut = DEFAULT_SHORTCUT; // Kept from early versions
    } else if (arg === "--no-shortcut") {
      shortcut = null;
    } else if (arg === "--shortcut") {
      const name = args[++i] ?? "";
      const { valid, error } = validateCommandName(name);
      if (!valid) fail(`Can't use "${name}" as a shortcut. ${error}`);
      shortcut = name === FULL_COMMAND || name === "none" ? null : name;
    } else if (arg.startsWith("--") || shellArg) {
      fail(`Unknown option: ${arg}`);
    } else {
      shellArg = arg;
    }
  }
  return { shellArg, shortcut };
}

function getShellProgram(shell: Shell, configFile: string): ShellProgram {
  if (shell === "bash") return configFile.endsWith(".zshrc") ? "zsh" : "bash";
  return /[\\/]WindowsPowerShell[\\/]/.test(configFile) ? "powershell.exe" : "pwsh";
}

export async function runSetup(args: string[] = []): Promise<void> {
  const { shellArg, shortcut: shortcutOption } = parseSetupArgs(args);
  console.log("Setting up Dash CLI...\n");
  const shell = parseShellArg(shellArg, SETUP_USAGE);

  const configFile = shell === "bash" ? getBashConfigFile() : getPowerShellProfile();
  const program = getShellProgram(shell, configFile);
  const configFiles = shell === "bash" ? [configFile] : [configFile, ...getPowerShellProfilesWithDash()];
  const current = findCurrentShortcut(configFiles);
  const settings = loadSettings();

  // Ask everything first, so that stopping halfway changes nothing.
  let shortcut: string | null;
  const prompt = new Prompt();
  try {
    console.log();
    settings.projectsDir = await askForProjectsDir(prompt, settings.projectsDir);
    if (shortcutOption !== undefined) {
      shortcut = shortcutOption;
    } else if (canShowMenu()) {
      prompt.close(); // Only one reader can use the terminal at a time
      shortcut = await chooseShortcut(current, program);
    } else {
      shortcut = await askForShortcut(prompt, current === undefined ? DEFAULT_SHORTCUT : current, program);
    }
  } catch (error) {
    if (!(error instanceof PromptClosedError)) throw error;
    console.error("\nSetup stopped before the last question. Nothing was changed.");
    process.exit(1);
  } finally {
    prompt.close();
  }

  console.log();
  saveSettings(settings);
  console.log(`✓ Projects folder: ${settings.projectsDir}`);
  if (shell === "bash") {
    setupBash(shortcut);
  } else {
    setupPowerShell(shortcut);
  }

  const command = shortcut ?? FULL_COMMAND;
  const reload = shell === "bash" ? `source ${toBashPath(configFile)}` : ". $PROFILE";
  console.log(`\nDone! Open a new terminal and type ${command} to open Dash.`);
  console.log(`To use it in this terminal, run: ${reload}`);
  if (shortcut) console.log(`The full command, ${FULL_COMMAND}, does the same.`);
  console.log(`\nRun ${FULL_COMMAND} --setup again to change these choices.`);
  console.log(`Before removing the npm package, run ${FULL_COMMAND} --uninstall to clean up your shell profile.`);
}

/**
 * Explain why choosing a project had no effect, if Dash ran without its shell
 * function. Earlier versions of the function work but don't announce themselves.
 */
export function explainMissingShellFunction(): void {
  if (process.env.DASH_CLI_SHELL) return;

  const hasOldFunction = (file: string) => existsSync(file) && OLD_FUNCTION.test(readFileSync(file, "utf-8"));
  // Try the usual places first, because finding a moved Documents folder is slow.
  if ([getBashConfigFile(), ...getProfilesIn(join(homedir(), "Documents"))].some(hasOldFunction)) return;
  if (getPowerShellProfileCandidates().some(hasOldFunction)) return;

  console.error("Dash can't change folders in this terminal yet.");
  console.error(`Open a new terminal and try again. If that doesn't help, run: ${FULL_COMMAND} --setup`);
}

export async function runUninstall(shellArg?: string): Promise<void> {
  console.log("Removing Dash CLI shell integration...\n");

  const shell = parseShellArg(shellArg, "Usage: dashcli --uninstall [bash|powershell]");

  if (shell === "bash") {
    uninstallBash();
  } else {
    uninstallPowerShell();
  }

  console.log("\nDone. You can now uninstall the npm package if needed.");
}

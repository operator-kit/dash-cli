import { existsSync } from "node:fs";
import React from "react";
import { render } from "ink";
import { App } from "./components/App.js";
import { getRecentAsync, addRecent, clearLastCommand, getCommandFile, writeLastCommand } from "./history.js";
import { getShortcutsAsync, getShortcutByTriggerAsync, generateCommand } from "./shortcuts.js";
import { hasSettings, loadSettingsAsync, saveSettings } from "./settings.js";
import { explainMissingShellFunction, runSetup, runUninstall } from "./setup.js";
import { initLog, log } from "./logger.js";

const HELP = `Usage: dash-cli [trigger...]

  dash-cli                  Open Dash
  dash-cli <trigger...>     Run one or more shortcuts
  dash-cli --setup          Choose your projects folder and shell shortcut
  dash-cli --uninstall      Remove Dash from your shell profile
  dash-cli -- <command>     Manage shortcuts (see dash-cli -- help)
  dash-cli --version        Show the version

The shortcut you chose during setup works the same way as dash-cli.`;

async function main() {
  const args = process.argv.slice(2);

  // Check for --debug flag
  const debugMode = args.includes("--debug");
  const filteredArgs = args.filter(arg => arg !== "--debug");

  initLog(debugMode);
  log("main() started");
  log(`args: ${JSON.stringify(filteredArgs)}`);

  // Anything still here is from an earlier run, and would run after this one.
  clearLastCommand();

  if (filteredArgs[0] === "--version" || filteredArgs[0] === "-v") {
    console.log(process.env.DASH_CLI_VERSION);
    return;
  }
  if (filteredArgs[0] === "--help" || filteredArgs[0] === "-h") {
    console.log(HELP);
    return;
  }

  // Handle CLI API via -- separator
  const separatorIndex = filteredArgs.indexOf("--");
  if (separatorIndex !== -1) {
    log("CLI mode detected");
    const { dispatch } = await import("./cli/index.js");
    await dispatch(filteredArgs.slice(separatorIndex + 1));
    return;
  }

  // Handle --setup command
  if (filteredArgs[0] === "--setup") {
    log("running setup");
    await runSetup(filteredArgs.slice(1));
    return;
  }

  // Handle --uninstall command
  if (filteredArgs[0] === "--uninstall") {
    log("running uninstall");
    await runUninstall(filteredArgs[1]);
    return;
  }

  // Handle trigger arguments for quick shortcut access (supports chaining)
  const triggerArgs = filteredArgs.filter(arg => !arg.startsWith("--"));
  if (triggerArgs.length > 0) {
    log(`quick shortcut access: ${triggerArgs.join(" ")}`);
    const allCommands: string[] = [];

    for (const trigger of triggerArgs) {
      const shortcut = await getShortcutByTriggerAsync(trigger);
      if (!shortcut) {
        console.error(`Shortcut not found: ${trigger}`);
        process.exit(1);
      }
      log(`found shortcut: ${shortcut.name}`);
      allCommands.push(...shortcut.command);
    }

    writeLastCommand(allCommands);
    explainMissingShellFunction();
    return;
  }

  // First run: set up instead of opening an empty list
  if (!hasSettings() && process.stdin.isTTY) {
    log("no settings, running setup");
    await runSetup();
    return;
  }

  // Load config files asynchronously
  log("loading settings...");
  const settings = await loadSettingsAsync();
  log(`settings loaded, projectsDir: ${settings.projectsDir}`);

  log("loading recent and shortcuts...");
  const [recentEntries, shortcutEntries] = await Promise.all([
    getRecentAsync(settings.recentCount),
    getShortcutsAsync(),
  ]);
  log(`loaded ${recentEntries.length} recent, ${shortcutEntries.length} shortcuts`);

  let selectedPath: string | null = null;
  let selectedDisplayName: string | null = null;

  log("about to render App...");
  const { waitUntilExit, unmount } = render(
    <App
      initialSettings={settings}
      recentEntries={recentEntries}
      shortcutEntries={shortcutEntries}
      onSelect={(path, displayName) => {
        selectedPath = path;
        selectedDisplayName = displayName;
        unmount();
      }}
      onSettingsSave={saveSettings}
    />,
    {
      exitOnCtrlC: true,
    }
  );
  log("render() returned, waiting for exit...");

  await waitUntilExit();
  log("app exited");

  if (selectedPath && selectedDisplayName) {
    addRecent(selectedPath, selectedDisplayName);
    writeLastCommand(generateCommand(selectedPath));
  }
  // Choosing a saved shortcut writes the command file from inside the app
  if (existsSync(getCommandFile())) {
    explainMissingShellFunction();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

# Dash CLI

A speedy little shortcut manager for your terminal.

## Features

- **Shortcuts** - custom triggers, multi-line commands, chainable
- **Project explorer** - scans for git repositories (configurable depth)
- **Instant startup** - cached results load immediately, background refresh
- Type-to-filter search
- Recent projects shown at top
- Nested project drill-down navigation
- Configurable via settings screen
- Works with Bash, Zsh, PowerShell and Git Bash on Linux, macOS and Windows
- CLI and GUI interface for managing shortcuts

## Quick Start

You need Node.js 20 or newer.

```bash
npm install -g @operatorkit/dashcli
dashcli
```

The first run asks where your projects are and what you'd like to type to open
Dash. The default is `d`, but you can choose any name. Then open a new terminal:

```bash
d
```

Dash lists the Git repositories inside your projects folder.

The examples below use `d`. The full command, `dashcli`, always works too.

## Shortcuts

### Quick Access

Jump directly to a shortcut by its trigger:

```bash
d myproj          # Run shortcut with trigger "myproj"
d 1               # Run shortcut with trigger "1"
dashcli work      # Same thing, using the full command
```

### Chaining Shortcuts

Chain multiple shortcuts together - commands run in sequence:

```bash
d 1 claude       # cd to project, then run claude
d work code      # cd to work project, then open VS Code
d proj test run  # Chain three shortcuts together
```

If any trigger in the chain doesn't exist, you'll get an error.

### Shortcuts Editor

Access the full shortcuts editor from the **Shortcuts** tab (`Tab` from Projects) to:

- **Custom triggers** - Use any text (e.g., `work`, `api`, `1`)
- **Multi-line commands** - Run multiple commands in sequence
- **Case sensitivity** - Toggle per-shortcut (default: case-insensitive)

Example shortcut:
```
Name:           My Project
Trigger:        proj
Case Sensitive: No
Commands:
  cd ~/projects/my-project
  code .
  npm run dev
```

### Quick Add

Press `Ctrl+T` on any project or recent item to quickly add it as a shortcut. This creates a shortcut with:
- Name: the project path
- Trigger: next available number (1, 2, 3...)
- Command: `cd '/path/to/project'`

To delete a shortcut, select it in the Shortcuts section and press `Ctrl+D` (confirm with y/n).

Edit shortcuts via the **Shortcuts** tab (`Tab` from Projects) to customize triggers or add more commands.

## Controls

| Key | Action |
|-----|--------|
| `↑` / `↓` | Navigate list |
| `Enter` | Select project |
| `→` / `←` | Drill into / back from nested projects |
| `PgUp` / `PgDn` | Page navigation |
| Type | Filter projects |
| `Ctrl+T` | Add shortcut (customizable) |
| `Ctrl+D` | Delete shortcut (in Shortcuts section) |
| `Ctrl+R` | Refresh projects list (customizable) |
| `Tab` | Cycle tabs (Projects → Shortcuts → Settings) |
| `Esc` | Clear filter / go back / save & exit / quit |

## Tabs

The app has three tabs, accessible by pressing `Tab`:

1. **Projects** - Main project list with shortcuts and recent projects
2. **Shortcuts** - Edit, add, and delete shortcuts
3. **Settings** - Configure app settings

## Settings

Press `Tab` twice from Projects to reach settings, or edit `~/.dash-cli/settings.json`:

| Setting | Default | Description |
|---------|---------|-------------|
| `projectsDir` | `D:\projects` | Root directory to scan |
| `maxDepth` | `4` | How deep to scan for nested repos |
| `skipDirs` | `node_modules,...` | Comma-separated patterns to skip (supports globs like `*.test`) |
| `showShortcuts` | `true` | Show shortcuts section in the main list |
| `showRecent` | `true` | Show recent projects section in the main list |
| `recentCount` | `5` | Number of recent projects to show (only visible when `showRecent` is true) |
| `visibleRows` | `12` | Viewport height |
| `selectedColor` | `#FFD700` | Highlight color for selected item |
| `shortcutColor` | `#69FFBE` | Color for shortcut items |
| `recentColor` | `#6495ED` | Color for recent items |
| `shortcutToggleKey` | `t` | Key for Ctrl+? to add shortcut |
| `refreshKey` | `r` | Key for Ctrl+? to refresh projects |

## Installation

### Install or Update

```bash
npm install -g @operatorkit/dashcli
```

If you installed Dash from this repository before it was on npm, it was called
`dash-cli`. Run `npm uninstall -g dash-cli`, install the new one, then run
`dashcli --setup`. Your shortcuts and settings are kept.

### Shell Setup

Setup runs the first time you start Dash. Run it again to change your projects
folder or shortcut:

```bash
dashcli --setup                    # Detect your shell and ask
dashcli --setup bash               # Bash, Zsh or Git Bash
dashcli --setup powershell         # PowerShell
dashcli --setup --shortcut p       # Use 'p' without asking
dashcli --setup --no-shortcut      # Only use 'dashcli'
```

Setup adds a small function to your shell profile, because a program can't change
its terminal's folder by itself. It makes a backup of the profile first. If the
shortcut you choose is already taken by another command, setup asks before using
it.

To remove Dash from your shell profile, run the uninstall command before removing
the npm package:

```bash
dashcli --uninstall                # Detect your shell
dashcli --uninstall bash           # Bash, Zsh or Git Bash
dashcli --uninstall powershell     # PowerShell
npm uninstall -g @operatorkit/dashcli
```

## CLI Options

```bash
dashcli --setup [shell]              # Choose your projects folder and shortcut
dashcli --uninstall [shell]          # Remove shell integration
dashcli --debug                      # Enable debug logging
d proj                               # Run shortcut "proj"
d 1 claude                           # Chain shortcuts together
```

| Flag | Description |
|------|-------------|
| `--setup` | Configure shell integration (bash/powershell) |
| `--uninstall` | Remove shell integration from your profile |
| `--shortcut <name>` | Set the shortcut during setup without asking |
| `--no-shortcut` | Set up without a shortcut |
| `--version` | Show the version |
| `--help` | Show usage |
| `--debug` | Enable debug logging to `~/.dash-cli/debug.log` |
| `[triggers...]` | Run one or more shortcuts by trigger |

## CLI Shortcut Management

Manage shortcuts from the command line using `dashcli -- <command>`. The `--` separator distinguishes CLI commands from trigger execution.

### Commands

#### `add` - Add a new shortcut

```bash
dashcli -- add <trigger> <command...> [--name "Name"] [--case-sensitive]
```

| Argument/Flag | Required | Description |
|---------------|----------|-------------|
| `<trigger>` | Yes | Unique trigger text (cannot contain spaces or start with `--`) |
| `<command...>` | Yes | One or more commands to run |
| `--name "Name"` | No | Display name (defaults to trigger) |
| `--case-sensitive` | No | Make trigger case-sensitive (default: case-insensitive) |
| `--json` | No | Output in JSON format |

```bash
# Basic usage (name auto-set to trigger)
dashcli -- add proj "cd /projects/myproj"

# Multiple commands
dashcli -- add proj "cd /projects/myproj" "code ."

# With custom name
dashcli -- add proj "cd /projects/myproj" --name "My Project"

# Case-sensitive trigger
dashcli -- add Proj "cd /projects/myproj" --case-sensitive
```

#### `list` - List all shortcuts

```bash
dashcli -- list [--json]
```

| Flag | Description |
|------|-------------|
| `--json` | Output full shortcut data as JSON |

```bash
# Human-readable table
dashcli -- list

# JSON output
dashcli -- list --json
```

Output example:
```
Shortcuts:
  proj    My Project    cd /projects/myproj, code .
  web     Website       cd /sites/web
```

#### `show` - Show shortcut details

```bash
dashcli -- show <trigger> [--json]
```

| Argument/Flag | Required | Description |
|---------------|----------|-------------|
| `<trigger>` | Yes | Trigger to look up |
| `--json` | No | Output as JSON |

```bash
dashcli -- show proj
```

Output example:
```
  Trigger:  proj
  Name:     My Project
  Case:     insensitive
  Commands:
    cd /projects/myproj
    code .
```

#### `edit` - Edit an existing shortcut

```bash
dashcli -- edit <trigger> [--name "Name"] [--trigger new] [--command "cmd"] [--case-sensitive] [--json]
```

| Argument/Flag | Required | Description |
|---------------|----------|-------------|
| `<trigger>` | Yes | Current trigger of shortcut to edit |
| `--name "Name"` | No | New display name |
| `--trigger new` | No | New trigger (must be unique) |
| `--command "cmd"` | No | Replace commands (comma-separated for multiple) |
| `--case-sensitive` | No | Set case-sensitive (flag present = true) |
| `--json` | No | Output as JSON |

```bash
# Change name
dashcli -- edit proj --name "My Awesome Project"

# Change trigger
dashcli -- edit proj --trigger myproj

# Replace commands
dashcli -- edit proj --command "cd /new/path"

# Multiple commands (comma-separated)
dashcli -- edit proj --command "cd /path,code ."

# Make case-sensitive
dashcli -- edit proj --case-sensitive

# Multiple changes at once
dashcli -- edit proj --name "New Name" --trigger newproj --case-sensitive
```

#### `rm` - Remove a shortcut

```bash
dashcli -- rm <trigger> [--json]
```

| Argument/Flag | Required | Description |
|---------------|----------|-------------|
| `<trigger>` | Yes | Trigger of shortcut to remove |
| `--json` | No | Output as JSON |

```bash
dashcli -- rm proj
```

#### `help` - Show usage

```bash
dashcli -- help
dashcli --        # Also shows help when no command given
```

### JSON Output

All commands support `--json` for machine-readable output:

```bash
# Success responses
dashcli -- add proj "cd /foo" --json
# {"success":true,"message":"Added: proj","shortcut":{...}}

dashcli -- list --json
# {"shortcuts":[...]}

dashcli -- show proj --json
# {"shortcut":{...}}

dashcli -- edit proj --name "New" --json
# {"success":true,"shortcut":{...}}

dashcli -- rm proj --json
# {"deleted":true,"trigger":"proj"}

# Error responses
dashcli -- show nonexistent --json
# {"error":"Shortcut not found: nonexistent"}
```

### Error Handling

Commands exit with code 1 on errors:

```bash
# Missing arguments
dashcli -- add
# Error: Usage: dashcli -- add <trigger> <command...> [--name "Name"] [--case-sensitive]

# Trigger collision
dashcli -- add existingTrigger "cmd"
# Error: Trigger "existingTrigger" collides with "existingTrigger" (case-insensitive) on "Existing Name"

# Not found
dashcli -- show nonexistent
# Error: Shortcut not found: nonexistent

# Invalid trigger
dashcli -- add "my trigger" "cmd"
# Error: Trigger cannot contain spaces
```

## Configuration Files

Stored in `~/.dash-cli/`:
- `settings.json` - User settings
- `shortcuts.json` - Shortcuts with triggers and commands
- `history.json` - Recent projects
- `cache.json` - Cached project scan (for instant startup)
- `last-command` - Commands to execute (sourced by shell wrapper)
- `debug.log` - Debug log (when running with `--debug`)

## Development

Use the Node.js version in `.nvmrc`.

```bash
npm ci
npm run dev          # Rebuild on every change
npm test             # Unit tests
npm run test:docker  # All Linux tests, without touching your own Dash setup
npm run build        # Build once
npm link             # Use your build as dashcli
```

See [docs/workflow.md](https://github.com/operator-kit/dashcli/blob/main/docs/workflow.md)
for how branches, tests and releases work.

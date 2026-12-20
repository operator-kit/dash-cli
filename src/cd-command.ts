// PowerShell also ends a single-quoted string at these curly quotes.
const SINGLE_QUOTES = /(['\u2018-\u201b]+)/;

/**
 * Builds a `cd` command that bash, zsh and PowerShell all read the same way,
 * without running anything in the folder's name. One shortcuts file can be
 * shared by several shells.
 *
 * Single quotes keep everything literal, but the shells escape a single quote
 * differently. Names that contain one are split into quoted parts that the shell
 * joins back together. PowerShell only joins them if the first character is bare.
 */
export function buildCdCommand(path: string): string {
  if (!SINGLE_QUOTES.test(path)) {
    return `cd '${path}'`;
  }

  // A bare backslash would escape the quote after it in bash, so write network
  // paths (\\server\share) with forward slashes, which Windows also accepts.
  const start = path.startsWith("\\") ? path.replace(/\\/g, "/") : path;
  const parts = start
    .slice(1)
    .split(SINGLE_QUOTES)
    .filter((part) => part !== "")
    .map((part) => (SINGLE_QUOTES.test(part) ? `"${part}"` : `'${part}'`));
  return `cd ${start[0]}${parts.join("")}`;
}

/**
 * The form used before `buildCdCommand`, which saved shortcuts may still have.
 */
export function buildLegacyCdCommand(path: string): string {
  return `cd "${path.replace(/"/g, '\\"')}"`;
}

/**
 * Returns the folder that a plain `cd` command goes to, or null.
 */
export function parseCdCommand(command: string): string | null {
  const argument = command.match(/^cd\s+(.+)$/)?.[1];
  if (!argument) return null;

  const legacy = argument.match(/^"((?:\\"|[^"])+)"$/);
  if (legacy) return legacy[1].replace(/\\"/g, '"');

  if (/^(?:[^\s'"]|'[^']*'|"[^"]*")+$/.test(argument)) {
    return argument.replace(/'([^']*)'|"([^"]*)"/g, (_, single, double) => single ?? double);
  }
  return /['"]/.test(argument) ? null : argument;
}

import { describe, expect, it } from "vitest";
import { buildCdCommand, buildLegacyCdCommand, parseCdCommand } from "./cd-command.js";

// e2e/shells.test.mjs checks that real shells read these commands correctly.
describe("cd commands", () => {
  it.each([
    ["/work/app", "cd '/work/app'"],
    ["/work/$(touch pwned)`id`", "cd '/work/$(touch pwned)`id`'"],
    ["/work/it's", `cd /'work/it'"'"'s'`],
    ["/work/it\u2019s", `cd /'work/it'"\u2019"'s'`],
    ["C:\\work\\it's", `cd C':\\work\\it'"'"'s'`],
    ["\\\\server\\it's", `cd /'/server/it'"'"'s'`],
  ])("quotes %s", (path, command) => {
    expect(buildCdCommand(path)).toBe(command);
  });

  it.each([
    "/work/app", "/work/two words", "/work/it's", "/work/'quoted'", '/work/"one"', "/work/it\u2019s", "C:\\work\\app",
  ])("reads back %s in both the current and earlier form", (path) => {
    expect(parseCdCommand(buildCdCommand(path))).toBe(path);
    expect(parseCdCommand(buildLegacyCdCommand(path))).toBe(path);
  });

  it("reads hand-written commands", () => {
    expect(parseCdCommand("cd ~")).toBe("~");
    expect(parseCdCommand("cd /work/app")).toBe("/work/app");
    expect(parseCdCommand("npm test")).toBeNull();
    expect(parseCdCommand("")).toBeNull();
    expect(parseCdCommand('cd "/work/app" && npm test')).toBeNull();
  });
});

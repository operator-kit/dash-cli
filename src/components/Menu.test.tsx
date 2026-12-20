import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderInk } from "../test/ink.js";
import { Menu } from "./Menu.js";

const items = ["one", "two", "three"].map((label) => ({ label, hint: `About ${label}`, value: label }));
const DOWN = "\u001B[B";
const UP = "\u001B[A";

describe("Menu", () => {
  it.each([
    [[], "one"],
    [[DOWN], "two"],
    [[UP], "three"],
    [[DOWN, DOWN, DOWN], "one"],
  ])("selects with the arrow keys and Enter (%j)", async (keys, expected) => {
    const onSelect = vi.fn();
    const app = renderInk(<Menu title="Pick" items={items} onSelect={onSelect} />);
    expect(app.output()).toContain("> one     About one");

    const exited = app.waitUntilExit();
    for (const key of keys) await app.input(key);
    await app.input("\r");
    await exited;

    const lastFrame = app.output().slice(app.output().lastIndexOf("Pick"));
    expect(lastFrame.trim()).toBe(`Pick\n> ${expected}`);
    expect(onSelect.mock.calls).toEqual([[expected]]);
    app.cleanup();
  });

  it("starts on the given item and can be cancelled", async () => {
    const onSelect = vi.fn();
    const app = renderInk(<Menu title="Pick" items={items} initialIndex={2} onSelect={onSelect} />);
    const exited = app.waitUntilExit();
    expect(app.output()).toContain("> three");

    await app.input("\u001B");
    await exited;

    expect(onSelect).not.toHaveBeenCalled();
    app.cleanup();
  });
});

import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderInk } from "../test/ink.js";
import { TextQuestion } from "./TextQuestion.js";

describe("TextQuestion", () => {
  it.each([
    ["typed keys", ["g", "o", "\r"], "go"],
    ["text pasted with a line break", ["go\r"], "go"],
    ["corrections", ["g", "p", "\u007F", "o", "\r"], "go"],
    ["spaces around the answer", [" go ", "\r"], "go"],
    ["an empty answer", ["\r"], ""],
    ["Esc, which drops the text", ["g", "\u001B"], ""],
  ])("accepts %s", async (_name, keys, expected) => {
    const onSubmit = vi.fn();
    const app = renderInk(<TextQuestion title="Name?" onSubmit={onSubmit} />);
    const exited = app.waitUntilExit();
    expect(app.output()).toContain("esc back");

    for (const key of keys) await app.input(key);
    await exited;

    expect(onSubmit.mock.calls).toEqual([[expected]]);
    const lastFrame = app.output().slice(app.output().lastIndexOf("Name?"));
    expect(lastFrame.replace(/\s+/g, " ").trim()).toBe(`Name? > ${expected}`.trim());
    app.cleanup();
  });
});

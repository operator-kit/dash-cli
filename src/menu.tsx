import React from "react";
import { render } from "ink";
import { Menu, type MenuItem } from "./components/Menu.js";
import { TextQuestion } from "./components/TextQuestion.js";
import { PromptClosedError } from "./prompt.js";

// Don't use Prompt after any of these. Once Ink has read from the terminal,
// readline can't hand it back on Windows, and the program hangs.

/** Menus need a real terminal, not piped input. */
export function canShowMenu(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

/** Shows a menu and returns the chosen value. Throws if it was cancelled. */
export function showMenu<T>(title: string, items: MenuItem<T>[], initialIndex = 0): Promise<T> {
  return show((answer) => <Menu title={title} items={items} initialIndex={initialIndex} onSelect={answer} />);
}

/** Asks for text. Returns "" to go back, and throws if it was cancelled. */
export function askText(title: string): Promise<string> {
  return show((answer) => <TextQuestion title={title} onSubmit={answer} />);
}

async function show<T>(question: (answer: (value: T) => void) => React.ReactElement): Promise<T> {
  const answers: T[] = [];
  const { waitUntilExit } = render(question((value) => answers.push(value)));
  await waitUntilExit();
  if (answers.length === 0) throw new PromptClosedError();
  return answers[0];
}

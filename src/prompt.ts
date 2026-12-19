import { createInterface, type Interface } from "node:readline";

/** Thrown when input ends before every question has an answer, as with Ctrl+C. */
export class PromptClosedError extends Error {}

/**
 * Asks questions one at a time. Reading through the line iterator keeps answers
 * that arrive early, as they do when input is piped.
 */
export class Prompt {
  private readonly readline: Interface;
  private readonly lines: AsyncIterator<string>;

  constructor() {
    this.readline = createInterface({ input: process.stdin, output: process.stdout });
    this.lines = this.readline[Symbol.asyncIterator]();
  }

  async ask(question = "> "): Promise<string> {
    this.readline.setPrompt(question);
    this.readline.prompt();
    const { value, done } = await this.lines.next();
    if (done) throw new PromptClosedError();
    return value.trim();
  }

  async confirm(question: string): Promise<boolean> {
    return /^y(es)?$/i.test(await this.ask(`${question} [y/N] `));
  }

  close(): void {
    this.readline.close();
  }
}

import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";

export async function promptPassword(question: string): Promise<string> {
  const rl = createInterface({ input: stdin, output: stdout, terminal: stdin.isTTY });
  if (stdin.isTTY) {
    stdout.write(question);
    // Hide what the user types.
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = () => {};
    const answer = await rl.question("");
    stdout.write("\n");
    rl.close();
    return answer;
  }
  const answer = await rl.question(question);
  rl.close();
  return answer;
}

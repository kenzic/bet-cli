import { Text } from "ink";
import { Marked } from "marked";
import { markedTerminal, type TerminalRendererOptions } from "marked-terminal";
import React from "react";

export type Props = TerminalRendererOptions & {
  children: string;
};

export default function Markdown({ children, ...options }: Props) {
  // A private instance: `marked.use()` on the shared singleton would stack
  // another terminal renderer extension on every render.
  const parser = new Marked(markedTerminal(options));
  const parsed = parser.parse(children, { async: false });
  return <Text>{parsed.trim()}</Text>;
}

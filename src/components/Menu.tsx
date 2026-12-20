import React, { useEffect, useState } from "react";
import { Box, Text, useApp, useInput } from "ink";
import { DEFAULT_SETTINGS } from "../settings.js";

export interface MenuItem<T> {
  label: string;
  hint?: string;
  value: T;
}

interface MenuProps<T> {
  title: string;
  items: MenuItem<T>[];
  initialIndex?: number;
  onSelect: (value: T) => void;
}

/**
 * A short list to choose one item from. Leaves just the chosen item on screen.
 */
export function Menu<T>({ title, items, initialIndex = 0, onSelect }: MenuProps<T>): React.ReactElement {
  const { exit } = useApp();
  const [index, setIndex] = useState(initialIndex);
  const [done, setDone] = useState(false);
  const labelWidth = Math.max(...items.map((item) => item.label.length));

  // Exit after the shortened menu has been drawn
  useEffect(() => {
    if (done) exit();
  }, [done, exit]);

  useInput((_input, key) => {
    if (done) return;
    if (key.upArrow) setIndex((i) => (i + items.length - 1) % items.length);
    if (key.downArrow) setIndex((i) => (i + 1) % items.length);
    if (key.return) {
      setDone(true);
      onSelect(items[index].value);
    }
    if (key.escape) exit();
  });

  return (
    <Box flexDirection="column">
      <Text>{title}</Text>
      {items.map((item, i) => {
        const selected = i === index;
        if (done && !selected) return null;
        return (
          <Text key={item.label}>
            <Text color={selected ? DEFAULT_SETTINGS.selectedColor : undefined}>
              {`${selected ? ">" : " "} ${item.label.padEnd(labelWidth)}`}
            </Text>
            {item.hint && !done && <Text dimColor>{`   ${item.hint}`}</Text>}
          </Text>
        );
      })}
      {!done && <Text dimColor>{"\n  ↑↓ move • enter choose • esc cancel"}</Text>}
    </Box>
  );
}

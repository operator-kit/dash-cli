import React, { useEffect, useState } from "react";
import { Box, Text, useApp, useInput } from "ink";
import TextInput from "./TextInput.js";

interface TextQuestionProps {
  title: string;
  /** Receives "" for Esc or an empty answer. */
  onSubmit: (value: string) => void;
}

/**
 * Asks for one line of text. Leaves the question and answer on screen.
 */
export function TextQuestion({ title, onSubmit }: TextQuestionProps): React.ReactElement {
  const { exit } = useApp();
  const [value, setValue] = useState("");
  const [done, setDone] = useState(false);

  // Exit after the answer has been drawn without its cursor and hint
  useEffect(() => {
    if (done) exit();
  }, [done, exit]);

  const submit = (answer: string) => {
    if (done) return;
    setValue(answer);
    setDone(true);
    onSubmit(answer.trim());
  };

  useInput((_input, key) => {
    if (key.escape) submit("");
  });

  return (
    <Box flexDirection="column">
      <Text>{title}</Text>
      <Text>
        {"> "}
        {done ? value : (
          <TextInput
            value={value}
            onChange={(next) => {
              // Pasted text can bring its own Enter along
              const [line, ...rest] = next.split(/[\r\n]/);
              if (rest.length > 0) submit(line);
              else setValue(line);
            }}
            onSubmit={submit}
          />
        )}
      </Text>
      {!done && <Text dimColor>{"\n  enter choose • esc back"}</Text>}
    </Box>
  );
}

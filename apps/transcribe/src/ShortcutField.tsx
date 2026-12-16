import { Button } from "@unmetered/ui";
import { useState, type KeyboardEvent } from "react";

const MODIFIERS = [
  { key: "ctrlKey", name: "Ctrl", label: "Ctrl" },
  { key: "altKey", name: "Alt", label: "Alt" },
  { key: "shiftKey", name: "Shift", label: "Shift" },
  { key: "metaKey", name: "Super", label: "Win" },
] as const;

/** "Ctrl+Alt+KeyD" becomes "Ctrl + Alt + D". */
export const shortcutLabel = (shortcut: string) =>
  shortcut
    .split("+")
    .map(
      (part) =>
        MODIFIERS.find((m) => m.name === part)?.label ??
        part
          .replace(/^(Key|Digit)(?=.$)/, "")
          .replace(/(?<=[a-z])(?=[A-Z])/g, " "),
    )
    .join(" + ");

/** Click it, then press the new shortcut. */
export function ShortcutField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (shortcut: string) => void;
}) {
  const [listening, setListening] = useState(false);
  const [held, setHeld] = useState("");

  const stop = () => {
    setListening(false);
    setHeld("");
  };
  const heldNow = (e: KeyboardEvent) =>
    MODIFIERS.filter((m) => e[m.key]).map((m) => m.name);
  const onKeyDown = (e: KeyboardEvent) => {
    if (!listening) return;
    const modifiers = heldNow(e);
    if (modifiers.length === 0 && (e.key === "Escape" || e.key === "Tab"))
      return stop(); // and let Tab move on
    e.preventDefault();
    if (e.repeat) return;
    if (/^(Control|Alt|Shift|Meta|OS)/.test(e.code))
      return setHeld(modifiers.join("+"));
    stop();
    onChange([...modifiers, e.code].join("+"));
  };

  return (
    <Button
      id={id}
      className="tabular min-w-40 shrink-0"
      aria-label={
        listening
          ? "Press the new shortcut, or Escape to keep the old one"
          : `Shortcut: ${shortcutLabel(value)}. Click to change it`
      }
      onClick={() => setListening(true)}
      onBlur={stop}
      onKeyDown={onKeyDown}
      onKeyUp={(e) => {
        if (!listening) return;
        e.preventDefault(); // releasing Space would click the button
        setHeld(heldNow(e).join("+"));
      }}
    >
      {!listening
        ? shortcutLabel(value)
        : held
          ? `${shortcutLabel(held)} + …`
          : "Press the keys"}
    </Button>
  );
}

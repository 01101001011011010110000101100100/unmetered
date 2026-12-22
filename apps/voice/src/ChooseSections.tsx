import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  Label,
  Select,
} from "@unmetered/ui";
import { useRef, useState } from "react";
import { joinSections, minutes, type Section } from "./books/text";
import { MAX_CHARS } from "./labels";

/** Asks which chapters or pages of a book to read aloud. */
export function ChooseSections({
  name,
  sections,
  onChoose,
  onChosen,
  onClose,
}: {
  /** Of the file. */
  name: string;
  sections: Section[];
  onChoose: (text: string) => void;
  /** The dialog is gone, and the keyboard can move to the text. */
  onChosen: () => void;
  onClose: () => void;
}) {
  const chosen = useRef(false);
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(0);
  const text = joinSections(sections.slice(from, to + 1));
  const tooLong = text.length > MAX_CHARS;
  const options = sections.map((s, i) => (
    <option key={i} value={i}>
      {s.title}
    </option>
  ));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title="What should be read?"
        description={name}
        onCloseAutoFocus={(e) => {
          if (!chosen.current) return;
          e.preventDefault();
          onChosen();
        }}
      >
        <div className="flex flex-col gap-4 p-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="from">From</Label>
            <Select
              id="from"
              value={from}
              onChange={(e) => {
                const next = Number(e.target.value);
                setFrom(next);
                setTo(Math.max(next, to));
              }}
            >
              {options}
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="to">To the end of</Label>
            <Select
              id="to"
              value={to}
              onChange={(e) => setTo(Number(e.target.value))}
            >
              {options.slice(from)}
            </Select>
          </div>
          <p
            role="status"
            className={
              tooLong ? "text-[12.5px] text-danger" : "text-[12.5px] text-muted"
            }
          >
            {tooLong
              ? "Too long to speak at once. Choose fewer, and do the rest after that."
              : `${duration(minutes(text))} of speech`}
          </p>
        </div>
        <DialogFooter>
          <Button
            size="sm"
            onClick={() => {
              setFrom(0);
              setTo(sections.length - 1);
            }}
          >
            Select all
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={tooLong}
            onClick={() => {
              chosen.current = true;
              onChoose(text);
            }}
          >
            Use this text
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function duration(minutes: number) {
  if (minutes < 1.5) return "About a minute";
  if (minutes < 60) return `About ${Math.round(minutes)} minutes`;
  const hours = Math.round(minutes / 6) / 10;
  return `About ${hours} ${hours === 1 ? "hour" : "hours"}`;
}

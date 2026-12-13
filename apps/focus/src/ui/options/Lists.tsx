import {
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  Input,
  Segmented,
  Select,
  useToast,
} from "@unmetered/ui";
import {
  Hash,
  ChevronDown,
  Download,
  ListPlus,
  Search,
  ShieldBan,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { PRESETS } from "../../core/content";
import {
  describeEntry,
  parseEntry,
  type EntryKind,
  type ListEntry,
} from "../../core/patterns";
import { MAX_LIST_ENTRIES, type ListName } from "../../core/settings";
import { exportJson, exportText, MAX_IMPORT_BYTES } from "../../core/transfer";
import { SiteAvatar } from "../parts";
import { send, type Live } from "../state";
import { Section, useSend } from "./fields";

const SHOWN = 400;

export function Lists({ live }: { live: Live }) {
  const [list, setList] = useState<ListName>(() =>
    location.hash === "#allow" ? "allow" : "block",
  );
  const entries =
    list === "block" ? live.settings.blockList : live.settings.allowList;
  const locked = live.lock.locked;
  // Removing from the block list or adding to the allow list loosens blocking.
  const canAdd = !(locked && list === "allow");
  const canRemove = !(locked && list === "block");

  return (
    <Section
      title="Lists"
      description={
        list === "block"
          ? "Sites on the block list are blocked whenever “Always block” is on, during schedules that use it, and during focus sessions."
          : "In allow-list mode every site is blocked except these. Use it for deep work in schedules or focus sessions."
      }
      actions={
        <Segmented
          label="Which list"
          value={list}
          onValueChange={setList}
          options={[
            {
              value: "block",
              label: (
                <>
                  <ShieldBan aria-hidden="true" />
                  Block list <Count n={live.settings.blockList.length} />
                </>
              ),
            },
            {
              value: "allow",
              label: (
                <>
                  <ShieldCheck aria-hidden="true" />
                  Allow list <Count n={live.settings.allowList.length} />
                </>
              ),
            },
          ]}
        />
      }
    >
      <AddForm list={list} disabled={!canAdd} />
      <ListView
        key={list}
        list={list}
        entries={entries}
        canRemove={canRemove}
        canAddPresets={list === "block"}
        locked={locked}
      />
    </Section>
  );
}

function Count({ n }: { n: number }) {
  return <span className="tabular text-[11px] text-subtle">{n}</span>;
}

function AddForm({ list, disabled }: { list: ListName; disabled: boolean }) {
  const [text, setText] = useState("");
  const [kind, setKind] = useState<"auto" | EntryKind>("auto");
  const [error, setError] = useState<string | null>(null);
  const preview = text.trim()
    ? parseEntry(text, kind === "auto" ? undefined : kind)
    : null;

  const submit = async () => {
    const parsed = parseEntry(text, kind === "auto" ? undefined : kind);
    if (!parsed.ok) return setError(parsed.error);
    const result = await send<{ added: number; value: string }>({
      type: "addEntry",
      list,
      input: text,
      kind: kind === "auto" ? undefined : kind,
    });
    if (!result.ok) return setError(result.error);
    setError(result.added ? null : `${result.value} is already on this list.`);
    if (result.added) setText("");
  };

  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="flex flex-wrap gap-2">
        <Input
          aria-label={
            list === "block" ? "Site or keyword to block" : "Site to allow"
          }
          placeholder={
            list === "block"
              ? "example.com, example.com/shorts or a keyword"
              : "docs.example.com"
          }
          value={text}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby="add-hint"
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          className="h-9 min-w-0 basis-full sm:basis-0 sm:flex-1"
        />
        <Select
          aria-label="Match"
          value={kind}
          disabled={disabled}
          onChange={(e) => setKind(e.target.value as typeof kind)}
          className="h-9 w-auto flex-1 sm:flex-none"
        >
          <option value="auto">Detect</option>
          <option value="domain">Domain</option>
          <option value="path">Path</option>
          <option value="keyword">Keyword</option>
        </Select>
        <Button
          type="submit"
          variant="primary"
          className="h-9 px-4"
          disabled={disabled || !text.trim()}
        >
          Add
        </Button>
      </div>
      <p
        id="add-hint"
        className={error ? "text-[12px] text-danger" : "text-[12px] text-muted"}
        role={error ? "alert" : undefined}
      >
        {error ??
          (disabled
            ? "Locked: adding to the allow list would loosen blocking."
            : preview?.ok
              ? `Will match ${describeEntry(preview).replace(/^Addresses/, "addresses")}.`
              : "A domain covers its subdomains. Add a path to block part of a site, or a single word to block any address containing it.")}
      </p>
    </form>
  );
}

function ListView({
  list,
  entries,
  canRemove,
  canAddPresets,
  locked,
}: {
  list: ListName;
  entries: ListEntry[];
  canRemove: boolean;
  canAddPresets: boolean;
  locked: boolean;
}) {
  const [query, setQuery] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const run = useSend();
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = [...entries].sort(
      (a, b) => b.addedAt - a.addedAt || (a.value < b.value ? -1 : 1),
    );
    return q ? sorted.filter((e) => e.value.includes(q)) : sorted;
  }, [entries, query]);

  return (
    <div className="flex min-h-0 flex-col rounded-xl border border-line bg-surface">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <div className="relative min-w-[160px] flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-subtle"
            aria-hidden="true"
          />
          <Input
            aria-label="Search this list"
            placeholder="Search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-7 pl-7"
          />
        </div>
        {canAddPresets && <PresetMenu />}
        <ImportButton list={list} locked={locked} />
        <ExportMenu list={list} entries={entries} />
        <Button
          size="sm"
          variant="ghost"
          disabled={!canRemove || entries.length === 0}
          onClick={() => setConfirmClear(true)}
        >
          <Trash2 aria-hidden="true" />
          Clear
        </Button>
      </div>
      {entries.length === 0 ? (
        <EmptyState
          icon={list === "block" ? <ShieldBan /> : <ShieldCheck />}
          title={
            list === "block"
              ? "Your block list is empty"
              : "Your allow list is empty"
          }
        >
          {list === "block"
            ? "Add a site above, use “Block” in the toolbar popup, or start from a category:"
            : "In allow-list mode an empty list blocks every site. Add the sites you need for work."}
          {list === "block" && canAddPresets && <PresetButtons />}
        </EmptyState>
      ) : filtered.length === 0 ? (
        <EmptyState icon={<Search />} title="No matches">
          Nothing on this list contains “{query}”.
        </EmptyState>
      ) : (
        <ul
          className="divide-y divide-[var(--border)]"
          aria-label={list === "block" ? "Blocked sites" : "Allowed sites"}
          data-testid="entries"
        >
          {filtered.slice(0, SHOWN).map((entry) => (
            <li
              key={entry.id}
              className="group flex items-center gap-3 px-3 py-2 hover:bg-hover"
            >
              {entry.kind === "keyword" ? (
                <span
                  aria-hidden="true"
                  className="grid size-7 shrink-0 place-items-center rounded-lg bg-elevated text-muted"
                >
                  <Hash className="size-3.5" />
                </span>
              ) : (
                <SiteAvatar host={entry.value.split("/")[0]!} />
              )}
              <div className="min-w-0 flex-1 leading-tight">
                <span
                  className="block truncate text-[13px] font-medium"
                  title={describeEntry(entry)}
                >
                  {entry.value}
                </span>
                <span className="block truncate text-[11.5px] text-muted">
                  {entry.kind === "domain"
                    ? "Whole site, with its subdomains"
                    : entry.kind === "path"
                      ? "Only this part of the site"
                      : "Any address containing this word"}
                </span>
              </div>
              <Badge tone={entry.kind === "domain" ? "neutral" : "accent"}>
                {entry.kind}
              </Badge>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`Remove ${entry.value}`}
                disabled={!canRemove}
                onClick={() =>
                  void run({ type: "removeEntry", list, id: entry.id })
                }
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {filtered.length > SHOWN && (
        <p className="border-t border-line px-3 py-2 text-[12px] text-muted">
          Showing {SHOWN} of {filtered.length.toLocaleString()}. Search to find
          others.
        </p>
      )}
      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title={`Clear the ${list} list?`}
        description={`This removes all ${entries.length.toLocaleString()} entries. Export the list first if you may want it back.`}
        confirmLabel="Clear list"
        onConfirm={() => void run({ type: "clearList", list }, "List cleared")}
      />
    </div>
  );
}

function PresetButtons() {
  const run = useSend();
  return (
    <span className="mt-3 flex flex-wrap justify-center gap-2">
      {PRESETS.map((preset) => (
        <Button
          key={preset.id}
          size="sm"
          onClick={() =>
            void run(
              { type: "addPreset", id: preset.id },
              `Added ${preset.name.toLowerCase()} sites`,
            )
          }
        >
          <ListPlus aria-hidden="true" />
          {preset.name}
        </Button>
      ))}
    </span>
  );
}

function PresetMenu() {
  const toast = useToast();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="ghost">
          <ListPlus aria-hidden="true" />
          Presets
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>Add a category</DropdownMenuLabel>
        {PRESETS.map((preset) => (
          <DropdownMenuItem
            key={preset.id}
            onSelect={async () => {
              const result = await send<{ added: number }>({
                type: "addPreset",
                id: preset.id,
              });
              if (!result.ok) toast({ title: result.error, tone: "error" });
              else
                toast({
                  title: result.added
                    ? `Added ${result.added} ${preset.name.toLowerCase()} sites`
                    : `${preset.name} sites are already on your list`,
                  tone: "success",
                });
            }}
          >
            <div className="min-w-0">
              <p>{preset.name}</p>
              <p className="truncate text-[11.5px] text-muted">
                {preset.sites.slice(0, 4).join(", ")}…
              </p>
            </div>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <p className="px-2 py-1.5 text-[11.5px] text-muted">
          Lists written by Unmetered Labs. Nothing is downloaded.
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ExportMenu({
  list,
  entries,
}: {
  list: ListName;
  entries: ListEntry[];
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="ghost" disabled={entries.length === 0}>
          <Download aria-hidden="true" />
          Export
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          onSelect={() =>
            download(
              `focus-${list}-list.json`,
              exportJson(list, entries, Date.now()),
              "application/json",
            )
          }
        >
          JSON (.json)
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() =>
            download(
              `focus-${list}-list.txt`,
              exportText(list, entries),
              "text/plain",
            )
          }
        >
          Text, one per line (.txt)
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface ImportReply {
  added: number;
  invalid: number;
  duplicates: number;
  skipped: number;
  issues: { line: number; text: string; error: string }[];
}

function ImportButton({ list, locked }: { list: ListName; locked: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [result, setResult] = useState<ImportReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Merging into the block list only adds blocking, so it stays allowed when locked.
  const allowed = !locked || (list === "block" && mode === "merge");

  const close = () => {
    setFile(null);
    setResult(null);
    setError(null);
    setMode("merge");
  };

  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => input.current?.click()}
        disabled={locked && list === "allow"}
      >
        <Upload aria-hidden="true" />
        Import
      </Button>
      <input
        ref={input}
        type="file"
        accept=".json,.txt,text/plain,application/json"
        className="hidden"
        data-testid="import-input"
        onChange={async (e) => {
          const chosen = e.target.files?.[0];
          e.target.value = "";
          if (!chosen) return;
          if (chosen.size > MAX_IMPORT_BYTES) {
            setFile({ name: chosen.name, text: "" });
            setError("The file is larger than 2 MB.");
            return;
          }
          setFile({ name: chosen.name, text: await chosen.text() });
        }}
      />
      <Dialog open={file !== null} onOpenChange={(open) => !open && close()}>
        <DialogContent
          title={`Import into the ${list} list`}
          description={file?.name}
        >
          <DialogBody className="flex flex-col gap-3">
            {result ? (
              <div
                role="status"
                className="flex flex-col gap-1.5 text-[13px]"
                data-testid="import-result"
              >
                <p className="font-medium">
                  Added {result.added.toLocaleString()}{" "}
                  {result.added === 1 ? "entry" : "entries"}.
                </p>
                {result.duplicates > 0 && (
                  <p className="text-muted">
                    {result.duplicates.toLocaleString()} already on the list or
                    repeated.
                  </p>
                )}
                {result.skipped > 0 && (
                  <p className="text-muted">
                    {result.skipped.toLocaleString()} not added: lists hold up
                    to {MAX_LIST_ENTRIES.toLocaleString()} entries.
                  </p>
                )}
                {result.invalid > 0 && (
                  <div className="text-danger">
                    <p>
                      {result.invalid.toLocaleString()} lines could not be read:
                    </p>
                    <ul className="mt-1 list-inside list-disc text-[12px]">
                      {result.issues.map((issue) => (
                        <li key={issue.line}>
                          Line {issue.line}: “{issue.text}”. {issue.error}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <>
                <p className="text-[13px] text-muted">
                  JSON exported from Unmetered Focus, a JSON array of sites, or
                  a text file with one site per line (lines starting with # are
                  ignored).
                </p>
                <Segmented
                  label="Import mode"
                  value={mode}
                  onValueChange={setMode}
                  options={[
                    { value: "merge", label: "Add to the list" },
                    { value: "replace", label: "Replace the list" },
                  ]}
                />
                {!allowed && (
                  <p className="text-[12.5px] text-danger">
                    Locked: replacing the list would loosen blocking.
                  </p>
                )}
                {error && (
                  <p role="alert" className="text-[12.5px] text-danger">
                    {error}
                  </p>
                )}
              </>
            )}
          </DialogBody>
          <DialogFooter>
            {result ? (
              <Button size="sm" variant="primary" onClick={close}>
                Done
              </Button>
            ) : (
              <>
                <Button size="sm" onClick={close}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busy || !allowed || !file?.text}
                  onClick={async () => {
                    if (!file) return;
                    setBusy(true);
                    const r = await send<ImportReply>({
                      type: "importList",
                      list,
                      text: file.text,
                      mode,
                    });
                    setBusy(false);
                    if (r.ok) setResult(r);
                    else setError(r.error);
                  }}
                >
                  Import
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

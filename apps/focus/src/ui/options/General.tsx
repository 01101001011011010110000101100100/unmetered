import {
  Badge,
  Button,
  Kbd,
  SettingRow,
  SUPPORT_TAGLINE,
  SupportLinks,
  Switch,
  ThemeSelect,
  type ThemeValue,
} from "@unmetered/ui";
import { applyTheme, readTheme, saveTheme } from "@unmetered/ui/theme";
import { useEffect, useState } from "react";
import type { Live } from "../state";
import { Panel, Section, useSend } from "./fields";

export function GeneralSection({ live }: { live: Live }) {
  const run = useSend();
  const [theme, setTheme] = useState<ThemeValue>(() => readTheme(localStorage));
  const [incognito, setIncognito] = useState<boolean | null>(null);
  const [shortcut, setShortcut] = useState<string | null>(null);

  useEffect(() => {
    void browser.extension
      .isAllowedIncognitoAccess()
      .then(setIncognito, () => setIncognito(null));
    void browser.commands.getAll().then(
      (commands) =>
        setShortcut(
          commands.find((c) => c.name === "toggle-focus")?.shortcut || "",
        ),
      () => setShortcut(null),
    );
  }, []);

  const openChromePage = (url: string) => void browser.tabs.create({ url });

  return (
    <Section
      title="Settings"
      description="Appearance, where blocking applies, and what this extension can and can't do."
    >
      <Panel title="Appearance">
        <SettingRow title="Theme">
          <ThemeSelect
            value={theme}
            onChange={(value) => {
              setTheme(value);
              saveTheme(localStorage, value);
              applyTheme(value);
            }}
          />
        </SettingRow>
        <SettingRow
          title="Motivational line on the blocked page"
          description="A short line written by us. Nothing is downloaded."
          htmlFor="quote"
        >
          <Switch
            id="quote"
            checked={live.settings.showQuote}
            disabled={live.lock.locked}
            onCheckedChange={(showQuote) =>
              void run({ type: "updateSettings", patch: { showQuote } })
            }
          />
        </SettingRow>
      </Panel>

      <Panel title="Where blocking works">
        <SettingRow
          title="Incognito windows"
          description={
            <>
              Chrome doesn't run extensions in incognito unless you allow it.
              Open the extension's details and turn on
              <span className="font-medium text-fg"> Allow in Incognito</span>.
            </>
          }
        >
          <span className="flex flex-wrap items-center justify-end gap-2">
            {incognito === null ? null : incognito ? (
              <Badge tone="accent">Allowed</Badge>
            ) : (
              <Badge tone="warning">Not allowed</Badge>
            )}
            <Button
              size="sm"
              onClick={() =>
                openChromePage(`chrome://extensions/?id=${browser.runtime.id}`)
              }
            >
              Open details
            </Button>
          </span>
        </SettingRow>
        <SettingRow
          title="Keyboard shortcut"
          description="Starts a focus session, or stops the current one (unless it's locked)."
        >
          <span className="flex flex-wrap items-center justify-end gap-2">
            {shortcut ? (
              <span className="flex items-center gap-1" aria-label={shortcut}>
                {shortcut.split("+").map((key) => (
                  <Kbd key={key}>{key}</Kbd>
                ))}
              </span>
            ) : (
              <span className="text-[12.5px] text-muted">
                {shortcut === "" ? "Not set" : "Unknown"}
              </span>
            )}
            <Button
              size="sm"
              onClick={() => openChromePage("chrome://extensions/shortcuts")}
            >
              Change
            </Button>
          </span>
        </SettingRow>
        <div className="py-3 text-[12.5px] text-muted">
          <p className="font-medium text-fg">Known limits</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-4">
            <li>
              Blocking applies to Chrome only, not other browsers or apps.
            </li>
            <li>
              Chrome's own pages (settings, the Web Store) and other extensions'
              pages can't be blocked.
            </li>
            <li>
              Path rules don't match addresses with an explicit port number,
              like example.com:8080/path.
            </li>
            <li>
              Sites already open in a background tab switch to the blocked page
              when blocking starts. A page that was already loaded may keep
              playing audio until then.
            </li>
            <li>Anyone who uses this browser can turn the extension off.</li>
          </ul>
        </div>
      </Panel>

      <Panel title="About">
        <div className="flex flex-col gap-1 py-3 text-[12.5px] text-muted">
          <p>
            <span className="font-medium text-fg">
              Unmetered Focus {browser.runtime.getManifest().version}
            </span>{" "}
            · every feature free, no account, no tracking.
          </p>
          <p>
            Your lists, schedules and stats stay in this browser's extension
            storage. Nothing is uploaded or synced.
          </p>
          {live.rules && (
            <p data-testid="rules-info">
              {live.rules.count.toLocaleString()} blocking{" "}
              {live.rules.count === 1 ? "rule" : "rules"} active
              {live.rules.skipped > 0 &&
                ` · ${live.rules.skipped.toLocaleString()} entries over Chrome's rule limit were skipped`}
              {live.rules.error && (
                <span className="text-danger">
                  {" "}
                  · Chrome rejected the rules: {live.rules.error}
                </span>
              )}
            </p>
          )}
        </div>
      </Panel>

      <Panel title="Support Unmetered Labs">
        <div className="pt-3 pb-1">
          <p className="text-[12.5px] text-muted">{SUPPORT_TAGLINE}</p>
          <SupportLinks className="mt-1" />
        </div>
      </Panel>
    </Section>
  );
}

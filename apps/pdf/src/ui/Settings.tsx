import {
  Button,
  SettingRow,
  SUPPORT_TAGLINE,
  SupportLinks,
  Switch,
  ThemeSelect,
  useToast,
  type ThemeValue,
} from "@unmetered/ui";
import { applyTheme, readTheme, saveTheme } from "@unmetered/ui/theme";
import { useId, useState } from "react";
import { formatBytes } from "../core/format";
import { LIMITS } from "../core/limits";
import { loadPrefs, savePrefs } from "../storage/prefs";
import { clearRecent } from "../storage/recent";

export function Settings() {
  const [theme, setTheme] = useState<ThemeValue>(() => readTheme(localStorage));
  const [prefs, setPrefs] = useState(loadPrefs);
  const toast = useToast();
  const recentId = useId();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[680px] space-y-6 px-4 py-6 sm:px-6">
        <section className="rounded-xl border border-line bg-surface px-4">
          <SettingRow
            title="Appearance"
            description="System follows your device setting."
          >
            <ThemeSelect
              value={theme}
              onChange={(value) => {
                setTheme(value);
                saveTheme(localStorage, value);
                applyTheme(value);
              }}
            />
          </SettingRow>
          <div className="border-t border-line" />
          <SettingRow
            title="Remember recent files"
            htmlFor={recentId}
            description="Keeps the last 10 PDFs (up to 50 MB each) in this browser so you can reopen them. Off by default. Turning it off deletes them."
          >
            <Switch
              id={recentId}
              checked={prefs.recentFiles}
              onCheckedChange={async (checked) => {
                const next = { ...prefs, recentFiles: checked };
                setPrefs(next);
                savePrefs(next);
                if (!checked) {
                  await clearRecent().catch(() => undefined);
                  toast({ title: "Recent files deleted", tone: "success" });
                }
              }}
            />
          </SettingRow>
          <div className="border-t border-line" />
          <SettingRow
            title="Clear recent files"
            description="Deletes every remembered file from this browser now."
          >
            <Button
              size="sm"
              variant="danger"
              onClick={async () => {
                await clearRecent().catch(() => undefined);
                toast({ title: "Recent files deleted", tone: "success" });
              }}
            >
              Clear
            </Button>
          </SettingRow>
        </section>
        <section className="space-y-2">
          <h2 className="text-[12px] font-semibold uppercase tracking-wide text-subtle">
            Support Unmetered Labs
          </h2>
          <div className="rounded-xl border border-line bg-surface px-4 pt-3 pb-1">
            <p className="text-[12.5px] text-muted">{SUPPORT_TAGLINE}</p>
            <SupportLinks className="mt-1" />
          </div>
        </section>
        <section className="space-y-2 text-[12.5px] text-muted">
          <h2 className="text-[12px] font-semibold uppercase tracking-wide text-subtle">
            Privacy and limits
          </h2>
          <p>
            Every tool runs inside this extension page. Files are read from your
            disk, processed in memory and saved with an ordinary download.
            Nothing is uploaded, and the extension has no permissions to read
            websites.
          </p>
          <p>
            Browser memory sets the practical limits: up to{" "}
            {formatBytes(LIMITS.maxFileBytes)} per file,{" "}
            {formatBytes(LIMITS.maxTotalBytes)} open at once,{" "}
            {LIMITS.maxPages.toLocaleString("en-US")} pages per document and{" "}
            {LIMITS.maxImages} images per conversion.
          </p>
        </section>
      </div>
    </div>
  );
}

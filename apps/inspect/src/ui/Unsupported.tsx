import { ShieldOff } from "lucide-react";
import { InspectLogo } from "./icons";

/** Shown when Chrome does not allow scripts on the current tab. */
export function Unsupported() {
  return (
    <main className="flex flex-col gap-3 p-4">
      <div className="flex items-center gap-2.5">
        <InspectLogo size={26} />
        <div className="leading-tight">
          <span className="block text-[10px] font-semibold tracking-[0.08em] text-subtle">
            UNMETERED LABS
          </span>
          <h1 className="text-[13.5px] font-semibold text-fg">
            Unmetered Inspect
          </h1>
        </div>
      </div>
      <div
        role="status"
        className="flex gap-3 rounded-[10px] border border-line bg-surface p-3"
      >
        <ShieldOff
          className="mt-0.5 size-4 shrink-0 text-muted"
          aria-hidden="true"
        />
        <div className="text-[12.5px] text-muted">
          <p className="mb-1 text-[13px] font-semibold text-fg">
            This page can't be inspected
          </p>
          <p>
            Chrome does not let extensions read its own pages (chrome://, the
            new tab page), the Chrome Web Store, other extensions or the
            built-in PDF viewer.
          </p>
          <p className="mt-2">
            For local files, enable{" "}
            <b className="font-medium text-fg">Allow access to file URLs</b> on
            this extension's details page.
          </p>
        </div>
      </div>
      <p className="text-[12px] text-subtle">
        Open a regular web page and click the toolbar button again.
      </p>
    </main>
  );
}

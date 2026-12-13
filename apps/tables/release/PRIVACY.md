# Unmetered Tables — Privacy policy

Last updated: 2026-12-13 (version 1.0.0). **Draft for owner review: add the
owner-approved contact before publishing.**

Unmetered Tables finds tables on the web page you are viewing and lets you
clean them up and export them. Everything happens inside your browser.

## What the extension reads

- Only the tab you are looking at, and only after you click the extension's
  toolbar button (Chrome's `activeTab` permission). It cannot read other tabs or
  pages in the background.
- On that page it reads the tables (HTML tables and ARIA grids) so it can list
  them and show a preview. It does not read form fields you are typing into,
  cookies, passwords or other page data.
- During a multi-page capture it clicks **only the button you picked**
  (for example "Next" or "Load more"), or scrolls the table you chose, and stops
  when you press Pause, Cancel or Finish, or when a stop condition is reached.

## What is stored, and where

| Data                                                                        | Where                                      | When                                                                                      | How to delete                                                                     |
| --------------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Tables you save                                                             | IndexedDB of the extension, on this device | Only when you press **Save** (popup, on-page toolbar or collection panel)                 | Delete a table in the workspace, **Clear saved tables** in Settings, or uninstall |
| Your edits to a saved table                                                 | Same IndexedDB record                      | Automatically after you edit a table you already saved; **Reset** returns to the original | As above                                                                          |
| Export preferences (format, delimiter, BOM, header row, formula protection) | `chrome.storage.local`                     | When you change them                                                                      | Uninstall the extension                                                           |
| Theme choice                                                                | Extension page `localStorage`              | When you change it                                                                        | Uninstall the extension                                                           |

Tables you only preview, copy or export are **not** stored. A multi-page
capture in progress lives in the page's memory and is discarded when you close
the panel, cancel, or leave the page, unless you save it.

## What is sent over the network

Nothing. The extension has no server, account, analytics, advertising,
tracking, crash reporting or remote code. All code, icons and fonts are
bundled in the package. Exports are created in your browser and saved through
Chrome's normal download flow; copying uses your clipboard and only happens
when you click a copy action.

## Permissions

- `activeTab`: read the current tab after you click the toolbar button.
- `scripting`: inject the extension's own bundled table reader into that tab.
- `storage`: keep export preferences on this device.

The extension requests no host permissions and cannot run on pages you have not
opened it on. Chrome does not allow extensions on some pages (for example
`chrome://` pages and the Chrome Web Store); the extension says so instead of
trying to work around it.

## Sale or sharing of data

The extension does not collect your data, so it is never sold, shared or
transferred, and is not used for credit, advertising or any purpose unrelated
to the extension's single purpose.

## Contact

OWNER TODO: owner-approved contact address or issue tracker URL.

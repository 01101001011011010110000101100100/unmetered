# Unmetered PDF — Privacy policy

Last updated: 2026-12-13 (version 1.0.0). **Draft for owner review: add the
owner-approved contact before publishing.**

Unmetered PDF merges, splits, organizes, converts, compresses and edits PDF
files. Everything happens inside your browser, on your device.

## What the extension reads

- Only the files you choose with the file picker or drop onto the app page.
- It does not read websites, tabs, browsing history, cookies or any other data.
  It has no permissions in Chrome at all.

## What is sent over the network

Nothing. The app page's content security policy blocks every network request
(`connect-src 'self' blob: data:`), and the extension contains no analytics,
advertising, crash reporting or remote code. Files are never uploaded.

## What is stored, and where

| Data                                                         | Where                                      | When                                                                         | How to delete                                                                  |
| ------------------------------------------------------------ | ------------------------------------------ | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Theme, image format and resolution, the recent-files setting | `localStorage` of the extension page       | When you change them                                                         | Uninstall the extension                                                        |
| Recent files (up to 10 PDFs, 50 MB each)                     | IndexedDB of the extension, on this device | **Only if you turn on "Remember recent files" in Settings** (off by default) | **Clear** in Settings, turn the setting off (which deletes them), or uninstall |

Files you open are otherwise kept only in memory while the tab is open and are
gone when you close it. Results are saved where Chrome saves your downloads.

## Your PDFs

Unmetered PDF never runs JavaScript or actions contained in a PDF, and it removes
document JavaScript, open actions, launch actions and XFA from the files it
writes.

## Children, sale of data, changes

The extension does not collect personal data, so there is nothing to sell or
share. Changes to this policy will be listed in the extension's release notes.

# Unmetered Focus — Privacy policy

Last updated: 2026-12-13 (version 1.0.0). **Draft for owner review: add the
owner-approved contact before publishing.**

Unmetered Focus blocks the websites you choose, on your schedule, and runs a
focus timer. Everything happens inside your browser, on your device.

## What the extension reads

- **The address of each page you open in a tab**, through Chrome's
  `webNavigation` API, only to compare it with your block and allow lists and,
  if it matches, to show the blocked page instead. Addresses are checked in
  memory and are not stored or logged, except as described under "Stats".
- It does **not** read page content, cookies, form data, passwords or anything
  you type on websites. It has no access to websites' content at all (no host
  permissions, no content scripts).
- Blocking itself is done by Chrome's built-in rule engine
  (`declarativeNetRequest`) from the rules your lists produce.

## What is sent over the network

Nothing. The extension makes no network requests of any kind: its pages'
content security policy is `connect-src 'none'`, there is no server, account,
sync, analytics, advertising, crash reporting, remote block list or remote code.

## What is stored, and where

| Data                                                                                                                                                    | Where                                                         | When                                            | How to delete                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------- |
| Block and allow lists, schedules, timer, friction and display settings                                                                                  | `chrome.storage.local`, on this device                        | When you change them                            | Remove entries, **Clear**, or uninstall                                          |
| Focus timer state                                                                                                                                       | `chrome.storage.local`                                        | While a session runs                            | Stop the session, or uninstall                                                   |
| Stats: focus minutes and rounds per day, and how often each blocked **site name** (host, such as `example.com`) was blocked per day, for up to 400 days | `chrome.storage.local`                                        | Only while **Keep stats** is on (on by default) | **Clear stats** in Stats, turn **Keep stats** off to stop counting, or uninstall |
| Optional password, as a salted PBKDF2-SHA-256 hash (never the password itself)                                                                          | `chrome.storage.local`                                        | Only if you set one                             | **Remove password** in Friction, or uninstall                                    |
| Temporary unblocks and the unlock window                                                                                                                | `chrome.storage.session` (memory, cleared when Chrome closes) | While they last                                 | They expire on their own                                                         |
| Theme                                                                                                                                                   | `localStorage` of the extension pages                         | When you change it                              | Uninstall                                                                        |

Exported lists are saved where Chrome saves your downloads, only when you click
**Export**. Imported files are read only when you choose them.

## Notifications and sound

If you turn them on, the extension shows a notification and/or plays a short
chime generated on the device when a focus round or break ends.

## Children, sale of data, changes

The extension does not collect personal data, so there is nothing to sell or
share. Changes to this policy will be listed in the extension's release notes.

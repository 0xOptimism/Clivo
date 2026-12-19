# Contributing to Melie

Thanks for helping improve Melie. Whether you’re sharing an idea or opening your first pull request, you’re welcome here.

## Ways to contribute

- [Suggest a feature](https://github.com/0xOptimism/Melie/issues/new?template=feature.yml). Tell us what you’re trying to do and how the change would help. A short example is enough to start a discussion.
- [Report a bug](https://github.com/0xOptimism/Melie/issues/new?template=bug.yml). Include the steps to reproduce it, what you expected, and what happened. Use fictional passages and URLs.
- **Improve the documentation.** If a step in the [user guide](docs/guide.md) was hard to follow, tell us where you got stuck or suggest clearer wording.
- **Contribute code or tests.** A fix for a search problem or a test for a browser layout we missed is a good place to start. For larger changes, open an issue first so we can agree on the behavior before you begin.

## Pick an issue

Anyone can take on an unassigned task on the [Rewind board](https://github.com/users/0xOptimism/projects/2/views/1). Check the issue for prerequisites, recent comments and linked pull requests. If nobody is working on it, leave a comment with your plan so a maintainer can assign it to you.

Look for `good first issue` if you’re new to Melie. For example, you can [write a sample article](https://github.com/0xOptimism/Melie/issues/13) with a text editor and a browser or [prepare comparison examples](https://github.com/0xOptimism/Melie/issues/14) with Node.js. Both tasks include their own checks and need no Mac or Melie build.

The `help wanted` label also covers larger tasks. Difficulty estimates how much of the code you’ll need to understand. Priority reflects the planned order of work, starting with offline reading, followed by version comparisons and optional images.

In your pull request, use the number of the task you completed, for example `Closes #13`. Leave the parent issue open for the remaining work.

## Start with an empty library

Follow the [installation instructions](README.md#try-it-locally) on an Apple Silicon Mac. After installing dependencies and rebuilding SQLite, start a development session with a temporary library.

```sh
MELIE_DATA_DIR="$(mktemp -d)" npm start
```

This instance uses a test socket and disables installation of the personal browser bridge. Quit it with ⌘Q before running integration tests. Run one GUI test at a time because they share that socket.

## Find the right code

| If you are changing… | Start here |
| --- | --- |
| Search, selection, and note editing | [useLibrary.ts](src/renderer/useLibrary.ts), [Reader.tsx](src/renderer/Reader.tsx) |
| The desktop window or an application operation | [main.ts](src/main.ts), [preload.ts](src/preload.ts), [shared.ts](src/shared.ts) |
| SQLite, migrations, and full-text search | [store.ts](src/store.ts), [db-worker.ts](src/db-worker.ts), [db-client.ts](src/db-client.ts) |
| Browser delivery or site buttons | [background.ts](src/extension/background.ts), [social.ts](src/extension/social.ts), [Host.swift](native/Host.swift) |
| The extension popup or permissions | [extension/](extension/) |
| Notion delivery | [notion.ts](src/notion.ts), [tests.ts](tests/tests.ts) |

Edit the popup and toolbar icons in `extension/` and the background and social scripts in `src/extension/`. The build writes the bundles into `extension/` and copies the shared colors, fonts, and artwork there. Reload the unpacked extension after rebuilding.

## How a capture travels

The extension gives a capture a stable ID and writes it to IndexedDB before attempting delivery. A Swift native messaging host passes it to Electron over a local socket. Electron waits for the SQLite worker to commit before acknowledging the capture. A retry uses the same ID.

- **Storage.** One worker owns SQLite. Add operations to [the allowlist](src/libraryOperations.ts) and call them through the async client. Keep source fields immutable. Notes and collection changes check the revision.
- **Search.** Return summaries in keyset pages. Fetch the full passage on selection and keep export snapshots inside storage and delivery. Check for stale replies when the query, filters, or selection change.
- **Browser.** Preserve the manifest key, which determines the extension ID and native host allowlist. Check the sender, top frame, granted site, and canonical post identity. Save only on a trusted click. Require a matching receipt token for browser edits. Scheduled retries must never launch the desktop app.
- **Notion.** Freeze the revision and destination at confirmation. Verify an uncertain delivery before taking further action. A missing query result alone cannot rule out a successful create. Use the fake transport in tests.

## Check your change

```sh
npm run check
```

This runs formatting checks, lint, TypeScript, the build, and the core tests. Use `npm run format` to apply formatting. The SQLite tests run inside Electron. After installing dependencies or changing Electron versions, run `npm run rebuild` again.

| Change | Additional check |
| --- | --- |
| Desktop or native messaging | `npm run test:ui` |
| Search, selection, or paging | `npm run test:pagination` |
| Query or export performance | `npm run test:performance` with 10,000 synthetic captures and 1,000 export records |
| Popup layout and states | `npm run build && npm run test:popup` |
| Browser queue and native delivery | `npm run test:browser` |
| X or Reddit layouts | `npm run test:social` |
| Packaging or background launch | `npm run package`, then `npm run test:ui -- --packaged` and `npm run test:cold-wake` |

The popup tests use headless Chrome with simulated browser APIs. To run them in Brave, use `POPUP_BROWSER="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" npm run test:popup`.

The native browser and social tests require Brave in `/Applications`. They use a temporary profile, synthetic pages, and uniquely named native host registrations that are removed on exit. Run them outside personal capture sessions. The social test grants permissions only to its temporary extension copy. Test reports and screenshots stay in the ignored `screenshots/` directory.

For a bundle identity change, keep a copy of the previous packaged Melie app outside `release/`. Build the current app with `npm run package`, then run the upgrade test with both test apps closed.

```sh
MELIE_PREVIOUS_BUNDLE="/path/to/previous/Melie.app" node --test tests/bundle-upgrade.cjs
```

This uses a temporary library, a simulated Notion destination and a mock Keychain. Before distribution, verify the signed upgrade in a separate macOS account with a disposable connection. Confirm Keychain access, browser capture after quitting, and that no empty library replaced the previous one.

## Open a pull request

Fork the repository and work on a branch. Keep each pull request focused on one change. Describe the behavior you observed, the fix, and how you tested it. If the change fixes a bug, include a regression test when practical.

Use fictional examples and redact local paths in reports. Keep personal notes, tokens, backups, and generated binaries out of commits and screenshots. Contributions are covered by the [MIT license](LICENSE).

<p align="center">
  <img src="docs/melie.png" width="100%" alt="Melie — Keep the lines you love.">
</p>

<p align="center">
  <strong>A web clipper for Mac that keeps the passage, the link, and your own words together.</strong><br>
  Works offline on Apple silicon. No account required.
</p>

<p align="center">
  <a href="#try-it-locally">Get started</a> ·
  <a href="#save-from-your-browser">Chrome &amp; Brave</a> ·
  <a href="docs/guide.md">User guide</a> ·
  <a href="https://github.com/users/0xOptimism/projects/2/views/1">Roadmap</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/library-dark.png">
  <img src="docs/library.png" width="100%" alt="Melie showing a saved passage about a garden at dusk, its source, and a separate personal note">
</picture>

## Write a note

Choose **New note** (⌘⇧N) to write without a source link. Type `/` at the start of a paragraph to pick a block, or type `##` followed by a space for a heading. Press **⌘S** in the editor to save. The same [formatting tools](docs/guide.md#write-a-note) work on notes attached to web captures.

## From a passage to an idea

Select a few lines in your browser and press **⌘⇧Y**. Add a thought while it’s fresh. Melie keeps the original words intact, even as your notes change.

When you remember what you wrote but forget where you read it, press **⌘F**. Search across your notes, saved passages, titles, and sites.

## Find related captures

Write *nocturnal pollinators* in a note about an orchard, and Melie can surface a field report about moths you saved last spring. Expand **Related captures** below the title to see what the two have in common.

![Melie suggests “Who visits a flower at midnight?” because the captures share “nocturnal pollinators” and “moths”](docs/related-captures.png)

Follow a match across collections and use the back arrow to return to your search. [How Melie finds matches on your Mac](docs/guide.md#related-captures)

## Try it locally

**0.2.0 · Alpha for Apple silicon Macs**

[![macOS checks](https://github.com/0xOptimism/Melie/actions/workflows/checks.yml/badge.svg)](https://github.com/0xOptimism/Melie/actions/workflows/checks.yml)

Install Node.js 22.22 or later, npm, and the Xcode Command Line Tools. Melie builds a Swift helper and uses a native SQLite module.

```sh
git clone https://github.com/0xOptimism/Melie.git
cd Melie
npm ci
npm run rebuild
npm start
```

Choose **New capture** (⌘N), enter a URL and title, and paste a passage. Add a note and save. Try searching for a word that appears only in the note (⌘F). You can star a capture, move it into a collection, or archive it.

## Save from your browser

1. In Melie, go to **Connections → Brave & Chrome → Show extension folder**.
2. Open `brave://extensions` or `chrome://extensions`. Enable **Developer mode**, choose **Load unpacked**, and select the `extension` folder.
3. In Melie, choose **Install local bridge**. Pin **Melie** in your browser toolbar.
4. Select some text on a web page. Press **⌘⇧Y** or choose **Save to Melie** from the context menu. Review the selection and click **Save capture**.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/browser-capture-dark.png">
    <img src="docs/browser-capture.png" width="392" alt="Melie showing the selected passage and its source before saving">
  </picture>
</p>

If you already use the unpacked extension, rebuild it with `npm run build` and click **Reload** on its card in your browser’s extensions page. Keep it installed to preserve waiting captures.

Keep Melie running when using the development build. If the desktop app is unavailable, the browser queues the capture until it can confirm delivery. [How retries and optional X and Reddit buttons work](docs/guide.md#browser-capture)

## Where your data goes

Melie stores new libraries in `~/Library/Application Support/Melie/melie.sqlite`. Existing libraries stay in their original folder. Choose **Settings → Show library in Finder** to locate yours. Anyone who can read the database can read its contents. Use **Settings → Back up** for a complete SQLite copy. **Export** produces portable JSON and readable Markdown. [Restore limits and backup details](docs/guide.md#backups-and-restore)

Notion is optional. **Send to Notion** lets you review one capture and its destination before sending a snapshot. Later edits stay local until you send another revision. Automated tests use a simulated Notion service. Live delivery still needs verification. [Set up a destination](docs/guide.md#notion)

## Build a Mac app

```sh
npm run package
```

The app is at `release/Melie-darwin-arm64/Melie.app`. This is an ad hoc signed development build without Apple notarization. Move it to its permanent location, open it, then install or repair the bridge from that copy. Explicit browser actions can then start Melie quietly in the background.

Closing the window keeps Melie in the menu bar. Press **⌘Q** to quit.

For a local test DMG or a signed and notarized release, follow the [macOS distribution guide](docs/distribution.md).

## Contribute

What if the page you quoted changes or disappears? [Rewind](https://github.com/0xOptimism/Melie/issues/2) is our plan for saving a readable copy offline and comparing it with later versions.

Browse [good first issues](https://github.com/0xOptimism/Melie/issues?q=is%3Aissue%20is%3Aopen%20no%3Aassignee%20label%3A%22good%20first%20issue%22) or [all tasks seeking help](https://github.com/0xOptimism/Melie/issues?q=is%3Aissue%20is%3Aopen%20no%3Aassignee%20label%3A%22help%20wanted%22). [See how to pick an issue](CONTRIBUTING.md#pick-an-issue) before you start.

All contributions are welcome. You can [report a bug](https://github.com/0xOptimism/Melie/issues/new?template=bug.yml), clarify a step in the setup guide, add a test, or submit a fix.

Have an idea that would make it easier to save, organize, or find passages? [Suggest a feature](https://github.com/0xOptimism/Melie/issues/new?template=feature.yml) and tell us how you’d use it. A short example is enough. Please leave private notes and URLs out of public issues.

The [contributor guide](CONTRIBUTING.md) covers the Electron and SQLite architecture, isolated test libraries, and the checks to run for each part of the project.

## License

[MIT](LICENSE) © 2026 Yannis

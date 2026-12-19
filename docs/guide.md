# Using Melie

[Back to the README](../README.md)

## Read and organize

Press **⌘N** to save a link or passage, **⌘F** to search, and **⌘,** for settings. Search covers titles, domains, passages, and notes. Results load 40 at a time. Use the source filter to narrow a collection to notes, web pages, tweets, or Reddit posts.

**Inbox** holds captures without a collection. Select a capture to read the full text. Edit your note or choose a collection and click **Save note**. The excerpt, original link, and capture time stay attached to the record. Archiving moves the capture out of the active library. You can bring it back from **Archive**.

If another editor saves a newer revision while you type, Melie keeps your draft visible. Copy the parts you want to keep, choose **Discard draft and reload**, then merge your changes into the latest note.

### Write a note

Use **New note** (⌘⇧N) to write without a link. Give the note a title, then press Return to start writing. Click **Save note** or press **⌘S** in the editor. Choose **Notes** in the source filter to see these notes. You can rename a standalone note by editing its title.

Type `/` on a new line to choose a block. Use the arrow keys and Return, or type a command such as `/h2` and press Return. Escape closes the menu. The toolbar also works on notes attached to saved passages.

| To write | At the start of a line, type |
| --- | --- |
| Heading 1, 2 or 3 | `#`, `##` or `###` followed by a space |
| Bullet or numbered list | `-` or `1.` followed by a space |
| Quote | `>` followed by a space |
| Code block | Three backticks and a space |

Use **⌘B** for bold, **⌘I** for italics, **⌘⇧S** for strikethrough and **⌘E** for inline code. Notes can contain up to 5,000 characters. Existing plain text stays literal when opened.

Formatting stays in the local library and JSON backup. Markdown export writes headings, lists and emphasis as Markdown. Search and Notion use the text of the note. To keep formatting intact, edit formatted notes in the Mac app. The browser popup can still change their collection.

On the first upgrade Melie makes a `.before-v4-…sqlite` copy beside the library. Older versions of Melie cannot open the upgraded library. Keep the backup if you plan to switch back.

### Delete archived captures

Open **Archive** and select a capture. Choose the trash icon next to **Restore from archive**, then **Delete permanently**. To delete everything in Archive, clear the search field, choose **All sources** and click **Empty archive**. Check the count before confirming. It includes captures beyond the current page.

Deletion removes the capture, its note and its local export history. You can’t undo it. Existing backups, files and Notion pages stay unchanged. For unfinished Notion exports, use **Exports → Check delivery** first. If any delivery remains unresolved, Melie cancels the entire deletion.

The extension can still show an old title in **Recent captures**, but its edit token no longer works. To save an X or Reddit post again, reload the post and click **Save to Melie**. This creates a new capture with an empty note.

Melie keeps the random IDs of browser saves that matched the deleted capture. For social posts it also keeps a hash of the platform and post ID and the deletion time. This lets Melie ignore older queued saves even when a previous version didn’t record their IDs. After updating the Mac app, reload the unpacked extension in each browser so it sends the original queue time. Keep it installed to preserve waiting captures.

### Related captures

Expand **Related captures** below the title to see up to three suggestions, each with the words the two captures share. Choose one to read it, then use the back arrow to return. Your search and filters stay in place. If you have an unsaved note, cancel the prompt and save your draft before leaving.

Melie compares titles, excerpts, and saved notes on this Mac. It favors distinctive words and two-word phrases, especially in titles and notes. Suggestions can come from any collection. Archived captures count toward word frequency but never appear as suggestions.

The section stays hidden when there’s no match. Short terms, common words, and ideas expressed in different words can go undetected.

## Browser capture

[Install the browser extension and bridge](../README.md#save-from-your-browser). On an HTTP or HTTPS page, select text and open the extension. Choose **Add a note or choose a collection** to organize the capture before saving. Leave the passage blank to save just the link. Passages are limited to 20,000 characters and notes to 5,000. The extension skips selections in editable fields. For inaccessible frames, internal pages, or embedded PDFs, copy a public source URL and use **New capture**.

### Waiting for the desktop app

**Saved in browser** means the capture is in a local queue. Keep the extension installed and leave its data intact until Melie confirms delivery. The queue holds up to 100 captures or 10 MiB. The browser retries periodically while Melie is running. To retry immediately, open Melie and click **Retry waiting captures**.

An explicit action can start the packaged app in the background. Scheduled retries cannot. If you move the app, open it at the new location and choose **Connections → Repair bridge**.

### Upgrading from an earlier Mac build

Quit Melie with **⌘Q**, replace the app in its usual location, and open it once before clipping with the app closed. This refreshes the installed browser helper for the new Mac bundle ID. Keep the extension installed in Chrome and Brave so waiting captures and editing receipts survive.

Leave your existing library in place, even if its folder is still named `Clivo`. If macOS asks for Keychain access, confirm that the request comes from the Melie build you installed. If access is denied, check **Connections → Notion**. Your saved connection and pending exports remain on this Mac.

After delivery, the browser keeps a receipt with the title, source type, time, identifiers, and an edit token. **Recent captures** shows the newest 20 receipts. Select a row marked **Saved on your Mac** to edit the note or move the capture to a different collection. The original passage stays unchanged. The extension keeps up to 100 delivered receipts. Older captures remain available in the desktop app.

### X and Reddit

In Melie, expand **Buttons on posts** and choose **Enable X buttons** or **Enable Reddit buttons**. Each option asks for access to that site's supported domains. Use the same control to revoke it.

Expand the post first, then click **Save to Melie**. Melie saves visible text, the permalink, the post ID, and available author and publication details. Media, quoted posts, and comment threads are outside the capture. If a site layout changes, select the passage manually.

Choose **Saved · Edit** to open that post in the Melie extension. Add a note or choose a collection there. You can also open Melie from the toolbar and choose **Recent captures**. Notes and collection names stay out of the web page.

After a page reload, every button starts at **Save to Melie** so the page cannot see your previous saves. Saving the same post again keeps the first excerpt and your note. If you saved it in another browser, edit it in the desktop library.

## Notion

Melie works without a Notion connection. To send a snapshot, create an internal connection with read and insert access and share the target database with it.

| Suggested property | Notion type | Required |
| --- | --- | --- |
| Name | Title | Yes |
| Melie export ID | Text | Yes |
| Source URL | URL | No |
| Captured at | Date | No |
| Collection | Text | No |

1. In **Connections → Notion**, enter the token and the database URL or ID.
2. Choose **Test connection**. Select the data source if the database offers several.
3. Review the property mapping and choose **Save connection**. Each field needs a distinct property.
4. Save any pending edits to a capture. Choose **Send to Notion**, review the destination, excerpt, and note, then confirm.

Each delivery records a specific revision and destination. Sending the same revision to the same destination reuses its export record. Editing a note later leaves the remote page alone.

If delivery is uncertain, go to **Exports → Check delivery**. Melie looks up the export ID and verifies the page properties and blocks. If a page is missing, duplicated, or edited, inspect the destination manually. The local snapshot stays available for comparison. Automated tests simulate these requests. A live Notion workspace has not been verified.

## Backups and restore

Open **Settings → Show library in Finder** to locate the active database. Keep it outside synced folders. Treat the database and exported files as private.

| Action | What it does |
| --- | --- |
| **Back up** | Writes a consistent SQLite copy, including the encrypted Notion token if connected. Access to the token depends on the macOS Keychain. |
| **Export** | Writes a JSON file with captures, collections, IDs, and export history, plus a Markdown copy for reading. Connection credentials and browser edit tokens are excluded. |
| **Restore** | Imports a Melie JSON file into a library with no captures or collections. The limit is 32 MiB, 1,000 captures, and 1,000 collections. |

For a large library, use a SQLite backup. A JSON export can exceed the restore limits. Melie also takes a backup beside the database before a schema migration. Restored Notion history never starts a delivery on its own. Reconnect Notion separately if needed.

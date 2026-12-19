# Distributing Melie for macOS

Melie ships as a disk image for Apple silicon Macs running macOS 13 or later. The Mac app includes the Swift browser bridge, the unpacked extension and SQLite. Chrome Web Store publication is separate. This workflow does not publish a GitHub Release, change the website or replace an installed copy.

| Command | Result | Apple account |
| --- | --- | --- |
| `npm run package` | Development app at `release/Melie-darwin-arm64/Melie.app` | None |
| `npm run dist:mac:preview` | Local DMG for testing the drag to Applications | None |
| `npm run dist:mac:check` | Check the signing identity, Xcode tools and Keychain profile | Required |
| `npm run dist:mac` | Sign the app and DMG, **upload the DMG to Apple**, staple and verify it | Required |
| `npm run dist:mac:resume` | Finish an existing submission without another upload | Required |

Keep the ad hoc app and `-LOCAL.dmg` on your test Mac. They have no Apple notarization ticket.

## Set up the signing Mac once

1. Use an Apple silicon Mac, native Node.js 22.22 or later, npm and full Xcode. Select Xcode's command line tools in **Xcode → Settings → Locations**. Confirm that `xcrun --find notarytool` and `xcrun --find stapler` work.
2. Check your [Apple Developer Program membership](https://developer.apple.com/account/) and note the [Team ID](https://developer.apple.com/help/glossary/team-id). Use the same team for signing and notarization.
3. Check for an existing **Developer ID Application** identity with `security find-identity -v -p codesigning`. An identity includes the private key. A certificate file alone cannot sign.
4. If needed, have the Account Holder [create a Developer ID Application certificate](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/). For a local certificate, [create a signing request in Keychain Access](https://developer.apple.com/help/account/certificates/create-a-certificate-signing-request) on this Mac, upload the request in Certificates, Identifiers & Profiles, then open the downloaded certificate on the same Mac. Check the identity again. Developer ID Installer is for installer packages. Melie uses a DMG.
5. If several valid identities are available, set `export MELIE_SIGN_IDENTITY="FULL_40_CHARACTER_FINGERPRINT"` using the matching fingerprint from step 3. Never select an identity by a partial name.
6. Generate an [app-specific password](https://support.apple.com/en-us/102654) with two-factor authentication enabled. Replace the two placeholders below. Enter the password only at the secure prompt.

```sh
xcrun notarytool store-credentials melie-notary \
  --apple-id "YOUR_APPLE_ACCOUNT_EMAIL" --team-id "YOUR_TEAM_ID"
```

The tool stores the password in Keychain after validation. Keep private keys, certificate exports and credentials out of Git, logs, chat, shell history and pull request builds. Back up your signing identity securely.

## Test a release candidate

The Swift browser helper targets macOS 13 explicitly, even on a newer build Mac. `npm run check` reads the deployment target from the compiled arm64 helper with `xcrun vtool`. No shell override is needed.

Use a fresh checkout of the reviewed commit. Check the version in `package.json` before building. The package and native host share `macBundleId` in `package.json` (`app.melie.desktop`). Preserve the extension manifest key. Test [upgrades from earlier builds](guide.md#upgrading-from-an-earlier-mac-build) with a disposable profile before distribution.

```sh
npm ci
npm run rebuild
npm run check
npm run package
npm run test:ui -- --packaged
npm run test:cold-wake
npm run dist:mac:preview
```

Run the GUI tests one at a time. Both use a temporary library and the helper inside the packaged app. To test the actual DMG, copy Melie.app to a temporary folder, eject the image and run the two tests with the path to the copied app.

```sh
MELIE_TEST_BUNDLE="/absolute/path/to/Melie.app" npm run test:ui -- --packaged
MELIE_TEST_BUNDLE="/absolute/path/to/Melie.app" npm run test:cold-wake
```

## Sign and notarize

```sh
npm run dist:mac:check
npm run dist:mac
```

The check queries Apple's submission history to validate the Keychain profile without uploading a build. Release signing enables the hardened runtime and secure timestamps. The Electron processes use the JIT entitlement. The Swift host and SQLite have no extra entitlements.

Following [Apple's disk image workflow](https://developer.apple.com/documentation/xcode/packaging-mac-software-for-distribution), the script signs the nested code, app and disk image. It checks the app, native binaries and Applications link inside the mounted image. It submits only the signed outer DMG. After Apple accepts that submission, it staples the ticket to a copy, validates the ticket, checks the signature and asks Gatekeeper to assess the image.

Only distribute the versioned DMG and its SHA-256 file in `release/Melie-<version>-arm64/`. The digest covers the final stapled bytes. Keep `pending.dmg`, `stapling.dmg` and `submission.json` private.

### If the command stops

- **Interrupted or timed out after submission** — Keep the same version, certificate and directory. Run `npm run dist:mac:resume`. This checks the original signature and digest and waits for the recorded submission ID.
- **No receipt after a possible upload** — Check `xcrun notarytool history --keychain-profile melie-notary` before retrying. Reconcile the submission with Apple's log and the SHA-256 of `pending.dmg`. Never assume a network failure means Apple received nothing.
- **Invalid or rejected** — Run `xcrun notarytool log SUBMISSION_ID --keychain-profile melie-notary`. Fix the reported component and prepare a fresh build. The release command refuses to overwrite an existing version directory. Preserve that directory separately before rebuilding the same unpublished version.
- **Stapling or Gatekeeper failure** — Resolve the cause and resume. Do not distribute intermediate images or bypass Gatekeeper.

## Before publishing

On a second Apple silicon Mac, use a browser to download the final DMG from a private test link. Verify the checksum with `shasum -a 256 -c Melie-<version>-arm64.dmg.sha256` in the download folder, replacing the version. Open the image, copy Melie to Applications, eject and launch normally. Test a new library, install the bridge from the permanent location and save a fictional passage with the browser extension. Quit Melie and repeat to check background launch. Confirm the note survives restarting.

Use a version tag and GitHub Release for publication. Mark test releases with a prerelease suffix. Link the website only to a tested, notarized asset.

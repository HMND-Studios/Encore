# Release Encore for Mac

Encore builds a direct-download disk image for Apple silicon Macs running macOS 15 or later. The release script keeps development builds separate and writes a final DMG only after Apple accepts the submission and the mounted copy passes verification. Publishing a GitHub release is a separate step.

## One-time setup

1. Install Xcode and its command-line tools and run `npm ci` at the repository root.
2. In Xcode, open **Settings → Accounts → your Apple Developer Program team → Manage Certificates**. Use the plus button to create **Developer ID Application**, or import an existing identity and its private key through Keychain Access. Apple requires the [Account Holder](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/) to issue a new local identity. The Installer certificate is for installer packages.
3. Check `security find-identity -v -p codesigning`. If more than one valid Developer ID Application identity appears, set `ENCORE_DEVELOPER_ID` to the intended 40-character SHA-1. The script chooses automatically when there is exactly one.
4. Run `./release.sh --setup` in Terminal. Follow Apple's interactive prompts to save the **Encore-Notary** profile in Keychain. For the Apple Account option, use the team ID and an app-specific password. If you already have an appropriate profile, set `ENCORE_NOTARY_PROFILE` to its name and skip setup. Keep passwords and private keys out of the repository, command history and chat.
5. Run `./release.sh --preflight` to check the certificate and profile. This contacts Apple without uploading the game.

## Build and check the DMG

Run these from the repository root.

```sh
./release.sh --check
./release.sh
```

The first command builds an ad hoc, hardened app, creates a temporary disk image, checks it read-only and removes it. It needs no Developer ID or Apple upload. The second command signs the app with Hardened Runtime and a secure timestamp, signs the disk image, submits it to Apple's notary service, staples and validates the returned ticket, and checks Gatekeeper for the image and mounted app. See [Apple's notarization workflow](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow).

The script prints the verified DMG path under `dist`. A SHA-256 checksum is stored beside it. Keep the development app and Keychain profile on your own Mac. The script preserves any earlier image with the same filename. Archive the previous file or increment the build number before making a replacement.

If the request is interrupted, check `xcrun notarytool history --keychain-profile Encore-Notary` before submitting again. For a rejected submission, use `xcrun notarytool log SUBMISSION_ID --keychain-profile Encore-Notary` to see the reason.

## First install and upgrades

Ask one friend to download the DMG normally, drag Encore into Applications, eject the disk, launch it and play Midnight Alley without an account. Have them play Neon Voltage on Medium Full Mix, copy a concert ticket and restart Encore to confirm that the score persists. A Gatekeeper warning is a failed install check. Record the message and build number.

Quit the older Encore before the first launch of the new build. The game reads the previous `com.personal.encore` profile once into an empty `com.hmndstudios.encore` profile. It preserves the old copy and leaves the native library at `~/Library/Application Support/Encore/library.json`. The two profiles do not synchronize after import. The importer supports the default WebKit local storage layout used by the previous Mac build. If a read fails, quit before starting a new Tour and check access to the original profile. macOS may prompt again for optional capture and player permissions.

The DMG includes the five original songs and game assets. No saved profile, imported tracks, captured audio or personal album covers are copied into it. Use music you have permission to play and analyze.

## Publish a release

1. Verify the exact candidate with web and Swift tests, the visual suite and a clean hosted Mac build including the offline DMG check. Keep signing keys out of pull requests.
2. Sign and notarize the same revision. Attach its DMG and matching SHA-256 file to a draft GitHub Release with system requirements, changes and known issues.
3. Download both files to a separate Mac and run `shasum -a 256 -c Encore-*.dmg.sha256` in a directory containing only this release. Complete the first-install check above.
4. After approval, publish the verified release. Check that a signed-out visitor can download the same files and update the README with the stable download link.

# Encore for Mac

Play guitar, bass or drums in a 3D rhythm game. Take five House songs from
the Garage to the Stadium, practice a tricky section of a local track or play
along with audio from a Mac app.

**[Download Encore 2.1.0 for Mac](https://github.com/HMND-Studios/Encore/releases/download/v2.1.0/Encore-2.1.0-4-arm64.dmg)** · [Release notes and checksum](https://github.com/HMND-Studios/Encore/releases/tag/v2.1.0)

Apple silicon · macOS 15 or later · Keyboard or controller

[Playing guide](docs/playing.md) · [Build from source](#build-from-source) · [Contribute](CONTRIBUTING.md)

## Install and play

HMND Studios distributes a Developer ID–signed app notarized by Apple. You don't need
Xcode, Node.js or a developer account to play.

1. Open the DMG, drag Encore into **Applications** and eject the disk image.
2. Open **Encore** from Applications. Choose **World Tour → Midnight Alley**.
3. Follow the soundcheck. The first three keyboard frets are **A**, **S** and **D**.
   For one keypress per note, choose **Tap** in **Settings → Controls**.

The House set works offline without an account or recording permission.
For a friendly challenge, finish a song and share a concert ticket. Your friend
can paste the ticket into **Challenge**. The ticket doesn't include your audio.

**Live Mac Audio** is optional. Select a single app to avoid including alerts
and other system sounds. See the [playing guide](docs/playing.md) for permissions,
album artwork requests, practice shortcuts and controller layouts.

If macOS blocks an installer, keep its security settings enabled. Check the
download source and report the exact warning and build number to the maintainers.

## Build from source

Install Xcode with Swift 6 and Node.js 22 with npm. From the repository root,
run the following for a local build without an Apple signing account.

```sh
npm ci
ENCORE_SIGN_ID=- ./build.sh
open ./Encore.app
```

The build replaces the previous Encore.app in this directory after verification.
Omit `ENCORE_SIGN_ID=-` to prefer an available Apple Development identity for
more stable macOS permissions. Set `ENCORE_OUTPUT_DIR` to build elsewhere.

See [Contributing](CONTRIBUTING.md) for tests and [Releasing](docs/releasing.md)
for packaging, signing and upgrades.

## License

[MIT](LICENSE) for code. The House music and artwork were generated with
ChatGPT and Gemini. [CC BY 4.0](ASSETS.md) applies to rights HMND Studios
can license in those assets, excluding branding.

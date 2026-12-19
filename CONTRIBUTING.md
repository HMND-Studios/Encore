# Contributing to Encore for Mac

Use GitHub Issues for bugs and feature ideas. Search for an existing issue
first. Include your macOS version, Mac model, input device, steps to reproduce
and what you expected. Remove personal paths, pairing codes and music library
details from screenshots or logs. Never upload private tracks or credentials.

For a change, fork the repository and create a branch from main. Follow the
[local build instructions](README.md#build-from-source). The Swift app in
`native/Sources/Encore` handles audio, input and macOS integration. The game
and Three.js renderer live in `web/src`. Edit source files and leave generated
bundles out of the commit.

Open a focused pull request explaining what changed, how you tested it and
any checks you skipped. Include before and after screenshots for visible
changes. Maintainers handle internal tracking and release signing.

Submit only work you can license under the project's [code](LICENSE) or
[asset](ASSETS.md) terms. Include provenance and credits for new assets.

## Verify a change

```sh
npm test
npm run build
swift test --package-path native -c release
npm run test:visual
```

The last command needs a logged-in Mac desktop with WebGL. It uses an invisible, click-through WebKit window with nonpersistent storage, loads actual house charts and substitutes a local bridge for audio, controllers and sharing. It checks both window sizes, soundcheck, menu actions, practice, unlocks, ticket export, a rematch, five venues, hints and rendering presets. Screenshots and a validated sample ticket go to `web/dist/screens` by default. For just the stage and foil checks, run `npm run test:visual -- /path/to/output --stage`. Use `--perf` for all three rendering presets. To also render listening copies of all five original songs, run `npm run test:visual -- /path/to/output --with-music`.

Each preset runs an eight-second measured Stadium sample after one second of warm-up. The console reports animation frame intervals, JavaScript frame submission time, peak draw calls and triangles across all passes. These numbers depend on display, WebKit, device and competing workloads. Frame submission time excludes asynchronous GPU work.

For a hardware check, use a test profile with a known source. Verify that denying permissions, closing the source, pausing, resuming and quitting leave other players alone and restore output. Try a controller disconnect during a hold, switch audio devices, and confirm calibration and streaming timing by ear.

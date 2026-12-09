# Eclipse / Tido

Choose **Eclipse / Tido** at startup, in Settings → Music service, or with the player's logo.

On a PC with GrooveDL installed, choose **Use GrooveDL account on this PC** in the library sidebar and confirm the import. Soranix copies the Tido addon configuration and Eclipse session into its own profile. GrooveDL's files stay untouched.

Otherwise:

1. Choose **Configure Tido addon** and paste the base or manifest URL from Eclipse.
2. Choose **Sign in to Eclipse**. Soranix opens the real `https://eclipsemusic.app/sign-in` page in a separate, isolated window. Complete the sign-in on that website; when Eclipse provides a session, Soranix verifies it, closes the window, and reconnects automatically. There is no email/password form inside Soranix. The website offers email, Google and Discord sign-in; support for each provider inside an embedded browser remains subject to that provider’s policies.
3. Search for music. The tabs show Songs, Artists, Albums, and Playlists. Opening an artist shows their releases with artwork; opening an album or playlist shows its songs.
4. Use Play, Enqueue, the playlist and queue windows, and the timeline as usual.
5. Choose **Audio quality** in the sidebar to change the next track's quality. The available options come from the addon itself. Encrypted streams are unsupported; choose a stereo option when necessary.

The **kbps** field shows the average compressed-file bitrate for FLAC, or the source bitrate reported by Tido for lossy streams such as AAC. Unknown bitrates are left blank.

**Saved songs and albums are local bookmarks**, not remote Eclipse library synchronization. Album pages have a Save album button. Right-click a song to save it. The existing mixed-playlist feature also accepts Tido tracks.

## Running from source

Use Node.js 22.12 or newer for installation:

```sh
npm ci
npm run test:eclipse
npm start
```

Use **Playback tools (FFmpeg)** in the Tido sidebar to download a checksum-verified private copy, or install FFmpeg for segmented DASH/HLS playback (on Debian: `sudo apt install ffmpeg`). An existing private FFmpeg can be selected without a system installation:

```sh
SORANIX_FFMPEG=/absolute/path/to/ffmpeg npm start
```

Direct audio streams play through a local range relay. Segmented streams are prepared into a private temporary FLAC before playback, so seeking works in both directions. Tido tracks are decoded and scheduled ahead on one Web Audio clock for gapless playback; queue changes, repeat/shuffle, pause, and seeking update the scheduled next track. The existing EQ and balance/ducking graph is retained. Sources are rendered at the audio context’s output sample rate. Silence already present in a recording is preserved. FLAC sources are remuxed without re-encoding; other supported audio is decoded to FLAC without restoring information lost in the original encoding. Preparation may take several seconds and uses temporary disk space (at most four cached tracks, each limited to 512 MiB). Decoded audio is limited to two tracks, up to 192 MiB each; encoded input for a decoded track is limited to 128 MiB. Oversized tracks and unsupported browser decoders use ordinary playback, which cannot guarantee a gapless transition. A next track that is not prepared in time also uses the normal handoff. Cached files are removed on normal exit. The app never publishes partial output after a failed FFmpeg operation.

Soranix never collects your password. You enter credentials only on Eclipse’s website (or its identity provider). The temporary sign-in browser has no Soranix preload/IPC bridge, uses an in-memory session, and clears its cookies/storage when closed. Only Eclipse-origin pages are inspected for the session token, which must pass Eclipse’s verification endpoint before being saved. Closing the window cancels the attempt. There is no supported external-app callback advertised by the current sign-in page; this automatic handoff uses the separate website window rather than inventing a default-browser redirect URL. Account tokens stay in the main process and go only to Eclipse. The addon-scoped token goes only to the configured addon origin, including its protected media proxy. Electron safeStorage encrypts the saved session when a system keyring is available; otherwise it is stored in a file readable only by the current user. Signed media URLs and authentication headers are not passed to the interface or FFmpeg command line.

Updates in this fork come from `painlessjeff2016/Soranix`, so an upstream update cannot silently remove the Eclipse integration.

## Verification

Set `SORANIX_TEST_FFMPEG=ffmpeg` to include the real segmented-audio integration test. The workflow also uses Chromium’s offline audio renderer to verify exact sample boundaries at 44.1 and 48 kHz. Run `npm run test:eclipse` for authentication, session renewal, token isolation, quality validation, HTTP ranges, manifest URL resolution, and renderer tests. Live provider tests require your own account and are deliberately excluded from automated tests and source control.

The browser sign-in integration test runs against an isolated website fixture by default. A live handoff can optionally be checked with an existing private session file via `SORANIX_TEST_ECLIPSE_SESSION_FILE`; it never needs or logs a password. Fresh interactive Google/Discord authentication requires a user and is not part of CI.

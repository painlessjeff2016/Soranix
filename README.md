> **This fork adds Eclipse / Tido support.** See [setup and playback details](ECLIPSE.md).

# Soranix

**A classic-style desktop music player for Spotify (Premium or free), YouTube Music, SoundCloud and your own music files on Windows, now also on Linux (test build).**
Skinned, dockable windows, a real playlist editor, MilkDrop-style visuals, synced lyrics, song comments in IRC style, playlists that mix songs from every service, downloads, a Discord "Listening to" activity, Last.fm scrobbling, and a design built around one goal: use as few Spotify requests as possible, so you don't hit Spotify's cooldowns.

**Spotify mode** (green), with the default skin: player, equalizer, playlist, library, Now Playing and the new Visualizer window:

![Soranix in Spotify mode: the player, equalizer, playlist editor, library with a search, Now Playing and the Visualizer window](docs/screenshots/spotify.png)

**YouTube Music mode** (red):

![Soranix in YouTube Music mode: the same windows in red, with a YouTube Music search open in the library](docs/screenshots/youtube-music.png)

**SoundCloud mode** (orange):

![Soranix in SoundCloud mode: the same windows in orange, with a SoundCloud search open in the library](docs/screenshots/soundcloud.png)

**Classic skins:** load any Winamp `.wsz` skin and every window wears it (here: Winamp5 Classified).

![Soranix wearing a classic Winamp skin](docs/screenshots/skin.png)

**Mixed playlist:** Spotify songs in green, YouTube Music songs in red, one after the other.

<p align="center"><img src="docs/screenshots/mixed-playlist.png" alt="The playlist window with two Spotify songs in green and two YouTube Music songs in red" width="600"></p>

**Local player** (blue): your own music files, with their covers and `.lrc` lyrics. No sign-in, no internet.

![Soranix as a Local player: My music lists the songs of a music folder with their covers, the playlist holds two albums, and Now Playing shows the cover and synced lyrics from an .lrc file](docs/screenshots/local-player.png)

> Unofficial, fan-made project. Not made, endorsed or supported by Spotify, YouTube, SoundCloud, Discord or Last.fm. "Spotify" is a trademark of Spotify AB; "YouTube Music" is a trademark of Google LLC; "SoundCloud" is a trademark of SoundCloud Global Limited & Co. KG; "Discord" is a trademark of Discord Inc.; "Last.fm" is a trademark of Last.fm Ltd.

## Download

Everything is on the [Releases page](../../releases/latest).

| System | File |
|---|---|
| Windows | `Soranix-<version>.msi` |
| Ubuntu / Debian / Mint | `soranix_<version>_amd64.deb` |
| Other Linux (x64) | `Soranix-<version>-x86_64.AppImage` |

### Windows

Download the `.msi` and run it.

- Installs for your Windows user only (no administrator rights) into `%LOCALAPPDATA%\Programs\Soranix`, with Start menu and Desktop shortcuts.
- The MSI isn't code-signed, so SmartScreen may say "Unknown publisher" the first time: **More info > Run anyway**.
- A newer MSI upgrades the installed copy. Uninstalling keeps your login and settings (`%APPDATA%\Soranix`).
- **Updates:** from version 1.0.327 on, Soranix checks this repo's Releases twice a day and **asks before installing** anything. When you press **Install**, it downloads the new MSI, checks its SHA-256 fingerprint against the one published with the release, then closes, updates and starts again. **Settings > Check for updates** checks right away.

### Mac (on hold)

There is no Mac download for the current version yet. When there is one:

1. Open the `.dmg` and drag **Soranix** to **Applications**.
2. The app isn't signed by Apple yet, so run this once in Terminal:
   ```
   xattr -cr /Applications/Soranix.app
   ```

> [!WARNING]
> Spotify doesn't play in the Mac build yet. It still needs the castLabs VMP signature.

### Linux (test build)

- **.deb** (Ubuntu, Debian, Mint): install it with
  ```
  sudo apt install ./soranix_<version>_amd64.deb
  ```
  then open Soranix from your app menu.
- **AppImage** (other distributions): make it executable and run it. On Ubuntu 24.04 or newer it may need `--no-sandbox`:
  ```
  chmod +x Soranix-<version>-x86_64.AppImage
  ./Soranix-<version>-x86_64.AppImage --no-sandbox
  ```
- On Wayland desktops Soranix runs through XWayland, because its see-through windows need X11.

### What differs on Mac and Linux

Both have the Windows version's features. A few things work a little differently:

- **Updates:** Soranix tells you about a new version and installs it when you agree. The `.deb` asks for your password.
- **Not confirmed on a real Mac yet:** lowering the music while someone talks.
- **Lower music while someone talks:** on Mac it needs macOS 14.4 or newer, which asks for permission the first time. On Linux it needs `pulseaudio-utils`.
- **Copied music links:** on Mac this is off until you turn it on in Settings > Links.
- **Player buttons:** right-click the Soranix icon in the Dock (Mac) or the taskbar (Linux), instead of the buttons under the Windows taskbar preview.
- **Global hotkeys:** on Linux with Wayland, the desktop may keep them from working in other apps.

Media keys and the system's now-playing controls work on all three.

## One-time setup (about 3 minutes)

**Spotify Free (any account, no setup):** in the library window choose **Spotify Free (no Client ID)** and sign in on Spotify's own page. Your Liked Songs, playlists, podcasts and artists come from Spotify, and the sound comes from YouTube Music. Switch later in **Settings > Spotify mode**.

**Spotify Premium (Spotify's own sound):** Soranix talks to Spotify through **your own** free Spotify developer app:

1. Go to <https://developer.spotify.com/dashboard>, log in and click **Create app**.
   - Name and description: anything you like.
   - **Redirect URI**: `http://127.0.0.1:8888/` (exactly like this), then **Add**.
   - Tick **Web API** and **Web Playback SDK**, then save.
2. Open the app's **Settings** and copy the **Client ID**.
3. Start Soranix, paste the Client ID in the library window and click **Connect**. You log in on Spotify's own page; Soranix never sees your password.
4. Getting a "403" error? In the dashboard, open **User Management** and add the email of the Spotify account you log in with.

Spotify Premium mode needs **Spotify Premium** (Spotify's rule for playback in third-party apps). Without Premium, use Spotify Free above.

**Local player needs no setup:** pick **Local player**, then **Open folder** or **Open file(s)**, or drop audio files onto Soranix.

**YouTube Music needs no setup:** pick **YouTube Music** when Soranix starts (or click the logo on the player to switch). Sign in with your Google account from the library to get your Liked music and playlists; searching and Discover work without signing in.

**SoundCloud needs no setup either:** pick **SoundCloud**; searching, Discover and playing work right away. For your Likes and playlists, use **Sign in to SoundCloud** in the library: SoundCloud's own sign-in page opens in a window, and once you're in, Soranix keeps the login fresh by itself. SoundCloud's bot check sometimes refuses sign-ins from some networks; then use **Sign in with authorized token** instead: open soundcloud.com in Firefox or Chrome, signed in, press F12 and copy the value of the `oauth_token` cookie (Firefox: Storage > Cookies; Chrome: Application > Cookies), then paste it into Soranix. It stays on your PC, is only sent to SoundCloud, and lasts about a day; Log out removes it.

**Last.fm (optional):** **Settings (Ctrl+P) > Last.fm > Connect to Last.fm...** explains the steps: make a free Last.fm API account once, paste its API key and shared secret, then allow Soranix on Last.fm's page in your browser.

## Features

**Player and windows**
- Main window with 7-segment time, scrolling title, visualizer, volume, balance, seek and the classic transport buttons.
- Windows snap and dock together, can be resized, rolled up (double-click a title bar) and moved across monitors.
- Sizes: Normal, Medium, Large, or any size: drag the grip in the player's bottom-right corner (it snaps to the sharp sizes when you let go close to one; your own size shows as **Size > Custom**). Optional **Always on top**.
- **Mouse wheel** over the player changes the volume (over the balance slider: the balance).
- Clicks pass through empty space to the apps behind it.
- Windows always open where you can see them: one that would open off-screen or between two monitors opens in the middle of the player's screen.
- Long menus (lots of playlists) scroll by themselves when you hover near their top or bottom edge, or with the mouse wheel.
- **Mini mode**: just the player bar, out of the way.

<p align="center"><img src="docs/screenshots/mini-mode.png" alt="Soranix in mini mode" width="440"></p>

**Skins and equalizer**
- Classic Winamp skins (`.wsz`): drop one in or pick it from the skin menu. The player, equalizer, playlist, library and every other window follow it. **Default skin** goes back.
- A 10-band **equalizer** with presets (Classical, Club, Dance, Full Bass and more), in its own window.

**Visualizer window (new)**
- A separate, resizable window with **17 looks**: Fire, Silver, Mirror, Scope, Waterfall, Circle, Classic, Rainbow, Neon, LEDs, Line, Starfield, Tunnel, Ring, Phase scope, Fountain and Plasma.
- ◀ ▶ switch looks, 🎲 picks one at random, and the right-click menu can pick **a new look with every song**.

<p align="center"><img src="docs/screenshots/visualizer-neon.png" alt="Visualizer: Neon" width="270"> <img src="docs/screenshots/visualizer-plasma.png" alt="Visualizer: Plasma" width="270"> <img src="docs/screenshots/visualizer-fountain.png" alt="Visualizer: Fountain" width="270"> <img src="docs/screenshots/visualizer-line.png" alt="Visualizer: Line" width="270"></p>

**MilkDrop**
- The MilkDrop visualizer (Butterchurn) reacts to Soranix's own sound. It runs in its own window or full screen, with a lyrics button on top.
- **Get MilkDrop presets**: search a big online collection of presets from inside Soranix and add the ones you like.
- **Favorite presets**: press ☆ (or `F`) on a preset you like. The ▼ next to it lists your favorites, and **Only my favorites** keeps Next, Random and Auto among them.
- The lyrics always show on MilkDrop (the same ones as the lyrics window), and song comments can run along the bottom.

<p align="center"><img src="docs/screenshots/milkdrop.png" alt="The MilkDrop visualizer" width="430"> <img src="docs/screenshots/get-presets.png" alt="The Get MilkDrop presets window" width="430"></p>
<p align="center"><img src="docs/screenshots/milkdrop-favorites.png" alt="MilkDrop with synced lyrics on top and the favorite presets list open, with Only my favorites" width="600"></p>

**Your music**
- **Library**: Liked Songs, Recently Played, Top Songs and Top Artists, Saved Albums, followed artists, podcasts, and all your playlists. **Double-click** a playlist in the sidebar to play it.
- **Playlists by other people** (ones you follow, Spotify's own, from search) show their first 100 songs; **Play** plays all of it.
- **Search**: Spotify-wide search. With Liked Songs or a playlist open, the search box searches inside that list instead.
- **Playlist editor** and **Spotify playlists you made**: drag songs up or down to reorder them (saved to Spotify), add and remove songs, create, rename and delete playlists. Your own **SoundCloud playlists** can be reordered the same way.
- **Up Next** and **Queue** windows show what plays next and the songs you queued.
- **Similar music after a search**: play a song from Search and a mix of related artists follows it instead of the other search results. Artists are spaced apart, karaoke and instrumental versions are left out, a few of your liked songs are mixed in, recently played songs aren't repeated, and skipping an artist early plays less of them.
- **Artist window**: bio and links (MusicBrainz, Wikipedia), discography, follow and unfollow.
- **Song info** and synced **lyrics** (LRCLIB) in Now Playing.
- Lyrics wrong or missing? **Search** in the lyrics window: type the song and artist, pick the right lyrics, and Soranix keeps your pick for that song. **Earlier / Later** fix the timing.
- **Lyrics themes**: Default, Player, Sunset, Neon, Paper, Ocean, Amber, Karaoke, Clean, Fire, or follow the skin.
- **Upload lyrics**: if LRCLIB has none for a song, paste them or open an `.lrc` / `.txt` file (plain or synced) and share them on LRCLIB for everyone.

<p align="center"><img src="docs/screenshots/lyrics-neon.png" alt="Lyrics theme: Neon" width="210"> <img src="docs/screenshots/lyrics-sunset.png" alt="Lyrics theme: Sunset" width="210"> <img src="docs/screenshots/lyrics-karaoke.png" alt="Lyrics theme: Karaoke" width="210"> <img src="docs/screenshots/lyrics-paper.png" alt="Lyrics theme: Paper" width="210"></p>
<p align="center"><img src="docs/screenshots/upload-lyrics.png" alt="The Upload lyrics window" width="430"></p>
- **Discover new music**: a grid of covers with a mix made for you. **New mix** and **More** each take 20 songs.

**Spotify Free (no Premium, no Client ID)**
- Sign in with any Spotify account, free ones too. Your library, playlists, podcasts, artists and search come from Spotify's web player; each song plays from YouTube Music.
- Each song is matched on YouTube Music by title, artist and length. Wrong one? Song info > **Wrong song? Pick another** fixes it for good.
- Your changes save on Spotify: like and unlike, add songs to a playlist (also by dragging a song onto it), remove songs, drag to reorder, create and delete playlists, save other people's.

**Local player: your own music files**
- MP3, FLAC, M4A, OGG / Opus and WAV, with their tags, covers (embedded, or `cover.jpg` / `folder.jpg`) and lyrics (an `.lrc` file next to the song, or lyrics in the file).
- **My music**: All songs, Albums, Artists and your Folders, with the search box filtering them. **+ Add Soranix downloads** adds the songs you downloaded. Added or changed files show up by themselves.
- The equalizer, visualizers and MilkDrop all work, and your files can sit in mixed playlists next to streamed songs. Song info has **Show in folder**.
- Files are only played from folders and files you picked; nothing is sent anywhere.

**Song comments (YouTube Music and SoundCloud)**
- Main menu > **Song comments**: the playing song's comments scroll by like an IRC channel (`[01:23] <name> text`).
- **SoundCloud:** comments appear at their moment in the song, like a live chat, and you can post your own at the current time.
- **YouTube Music:** the video's comments with replies; like them, post your own and subscribe. Times written in a comment jump to that moment.

**Download and import**
- Right-click songs or a playlist > **Download...**: M4A or MP3 with title, artist, album and cover, in a folder named after the playlist, plus an optional `.m3u8`. Spotify songs are matched on YouTube Music; SoundCloud songs come from SoundCloud, as the artist's original file when they allow downloads.
- My lists > **SoundCloud link...**: paste a SoundCloud song, playlist, album or someone's page to download it.
- My lists > **Import...**: open a playlist file (CSV from TuneMyMusic, Exportify, Soundiiz and others). Each song is found on YouTube Music and marked green, yellow or red; save it as a mixed playlist or download it.
- The download tools ([yt-dlp](https://github.com/yt-dlp/yt-dlp) and ffmpeg) aren't included: the first download fetches them from their official releases and checks their fingerprints.

**YouTube Music (in test)**
- Pick Spotify or YouTube Music at start, or switch any time with the logo. The whole skin turns red in YouTube Music mode.
- Same windows and controls: playlist, Up Next, queue, Now Playing, lyrics, mini mode, media keys and hotkeys.
- No ads. Discover (YouTube Music's picks for you), search with All / Songs / Videos / Albums / Artists / Playlists filters, Liked music and your playlists.
- Always the audio version of a song; **Video** in Now Playing shows the music video instead of the cover.
- Lyrics for music videos too: the song and artist are read from the video's title.
- Only the service you use runs, so YouTube Music mode never sends Spotify a request.

**SoundCloud (in test)**
- A third service, with the skin in SoundCloud orange. Same windows and controls as the other two.
- Search with Everything / Tracks / People / Albums / Playlists, Discover (SoundCloud's own sections as a grid of covers), your Likes and playlists.
- Right-click a song to like it or add it to one of your SoundCloud playlists; right-click an album, artist or playlist to play, queue or add it without opening it.
- Songs only on SoundCloud Go+ are marked "(Go+)" and skipped. If SoundCloud asks to check you're human, **Verify SoundCloud** appears in the library.

**Artists (YouTube Music and SoundCloud)**
- Clicking an artist opens the artist window with a Wikipedia bio, details and links (MusicBrainz), looked up by name.

**Discord activity**
- The Discord button (next to shuffle) shows **"Listening to YouTube Music"** or **"Listening to SoundCloud"** on your Discord profile, with the song, artist, cover and a progress bar. Nothing shows while paused.
- One-time setup in **Settings > Discord activity...**: make a Discord application per service in Discord's Developer Portal (named "YouTube Music" / "SoundCloud", which is what the title shows) and paste its Application ID. For Spotify, Discord already shows your listening by itself when Spotify is connected in Discord.

**Last.fm scrobbling**
- Songs you play on any of the three services are added to your Last.fm profile: "now playing" when a song starts, a scrobble once you've heard half of it (or 4 minutes). Podcasts and songs under 30 seconds don't count. Offline, scrobbles wait and are sent later.

**Mixed playlists**
- The playlist window shows each song in its service's colour: Spotify green, YouTube Music red, SoundCloud orange. Drag songs in from the library or Discover.
- **MY LISTS** (next to LIST OPTS): your own lists, saved on your PC, with songs from every service (and your own files) side by side.
- When the next song is from the other service, Soranix switches over by itself, usually in under a second. Your open windows stay open.

**Windows integration**
- Song, artist and cover in Windows' media flyout and lock screen. Its buttons and your keyboard's media keys control Soranix.
- Previous, Play, Pause, Stop and Next buttons in the taskbar preview.
- Shows in the taskbar and Alt-Tab like any app.

**Light on your PC**
- When Soranix is minimized or in the tray, nothing is drawn, so it barely uses the processor while the music plays (about 0.5% of one core in our test).
- The hidden Spotify web page skips Google's sign-in check and trackers, and closes after a minute without use. Around 500 MB of memory in all at idle, down from about 760 MB.

**About**
- **About** has tabs for Soranix, Credits, Keyboard shortcuts and Version history.

<p align="center"><img src="docs/screenshots/about.png" alt="The About window" width="430"></p>

## Keyboard shortcuts

| Action | Keys |
|---|---|
| Play / pause | `Space` |
| Next / previous track | `Ctrl + →` / `Ctrl + ←` |
| Shuffle / repeat | `Ctrl + S` / `Ctrl + R` |
| Volume up / down | `Ctrl + ↑` / `Ctrl + ↓` (or `↑` / `↓`) |
| Mute / unmute | `Ctrl + Shift + ↓` |
| Volume with the mouse | Mouse wheel over the player |
| Seek 5 seconds | `←` / `→` |
| Search Spotify | `Ctrl + K` or `Ctrl + L` |
| Search inside the open playlist or Liked Songs | `Ctrl + F` |
| Create a new playlist | `Ctrl + N` |
| Back / forward in the library | `Alt + ←` / `Alt + →` |
| Settings | `Ctrl + P` |
| Classic keys | `Z` previous, `X` play, `C` pause, `V` stop, `B` next, `S` shuffle, `R` repeat, `L` library |

While you're typing in a box (search, a playlist name, a dialog), keys go to the box. The only exceptions are `Ctrl + K`, `Ctrl + L` and `Ctrl + F`, which just move you to the search box.

## Built to avoid Spotify's cooldowns

Spotify apps in developer mode get blocked for an hour or more when they ask too often. Soranix is designed to ask as rarely as possible:

- **Saved copies on your PC.** Playlists are saved together with Spotify's version stamp, so a playlist only downloads again when it actually changed. Albums, artists, search results, top lists and song details are saved too, each for as long as it makes sense.
- **One request line.** Requests go out a few at a time with small gaps. Big jobs run slowest. When Spotify asks to wait, Soranix waits exactly as long as Spotify says (the `Retry-After` header) and pauses only that kind of request.
- **Safe limits.** Kinds of request that Spotify blocks for long periods are counted. Past a safe number per half hour, Soranix uses its saved copy or another route (Search) before Spotify would block.
- **No wasted requests.** Up Next is worked out locally. The playlist list refreshes every 30 minutes, checks its first page before fetching the rest, and pauses while you're away. Your own changes update the saved copies directly instead of downloading again.
- **Still usable during a block.** Saved playlists, albums and artists keep opening while Spotify makes you wait.

Saved copies take very little space (well under 1 MB for a typical library). Anything unused for 60 days is cleaned up automatically, and **Settings > Clear cache** empties it all.

## Spotify's limits (not bugs)

- **Playlists by other people:** since February 2026, Spotify only lets apps list the songs of playlists you made or collaborate on. For other public playlists, Soranix reads their first 100 songs from Spotify's public embed player instead (no album names or covers there); **Play** still plays all of it. Other people's private playlists can't be listed.
- **Search results:** 10 per page; **More** loads the next page.
- **Accounts:** development-mode Spotify apps work for the owner plus up to 5 users added in User Management.
- **Genres:** Spotify no longer gives apps genres or related artists, so the similar-music mix gets related artists from Deezer's free public API (only the artist's name is sent).

## Troubleshooting

- **White flashing:** Soranix draws its windows with your graphics card, which some older or buggy graphics drivers can't handle. Choose **Settings > Hardware acceleration > Always off** and restart. **Automatic** (the default) already turns it off on very old drivers, and after Soranix's graphics part crashes twice. With it off, everything still works; MilkDrop runs slower.

## Privacy

- Your login and settings stay on your PC (`%APPDATA%\Soranix`). There's no Soranix server.
- The visualizers analyse Soranix's own sound locally. Nothing is recorded or sent anywhere.
- Outside Spotify (and Last.fm, if you connect it), Soranix only contacts public music databases: LRCLIB (lyrics), MusicBrainz and Wikipedia (artist info) and Deezer (related artists). It sends them song or artist names only.
- In YouTube Music mode, Soranix plays through YouTube Music's own website in a hidden window, signed in with your Google account (if you sign in). Lyrics there also come from a public lyrics service, looked up by the song's YouTube ID.
- In SoundCloud mode, Soranix asks SoundCloud's web API itself (with the public client ID SoundCloud's website uses) and plays SoundCloud's own stream links. Your SoundCloud token, if you add one, is kept on your PC and only sent to SoundCloud.
- The Discord activity is only sent to the Discord app on your PC (its local connection), and only while it's on and something plays.
- Last.fm, only if you connect it: the song, artist, album, length and time you played it, sent to Last.fm with your Last.fm login. Your Last.fm API key and login stay on your PC.
- Songs of other people's Spotify playlists come from Spotify's public embed player page (open.spotify.com/embed); nothing about you is sent with it.
- Spotify Free signs in on open.spotify.com in a hidden Soranix window, with Spotify's own sign-in page (Soranix never sees your password). Your library is read there, and each song is looked up on YouTube Music by its title and artist.
- The Local player reads only the folders and files you pick, and makes no requests at all (lyrics fall back to LRCLIB only when a song has no `.lrc` or lyrics of its own).
- Song comments are read from the playing song's YouTube or SoundCloud page. Likes and posts are only sent when you press them, with your own account.
- Downloads: the first one fetches yt-dlp and ffmpeg from their official GitHub releases; songs then come from YouTube Music or SoundCloud.

## Building from source

Needs Node.js, plus a [castLabs EVS](https://github.com/castlabs/electron-releases/wiki/EVS) account to VMP-sign the app (Spotify's DRM refuses to play in unsigned builds).

```powershell
npm install
node build.js                                                      # release\Soranix\Soranix.exe
powershell -ExecutionPolicy Bypass -File installer\build-msi.ps1   # dist\Soranix-<version>.msi (needs WiX 3 in tools\wix3)
```

- `npm start` runs the app straight from the source folder.
- `powershell -ExecutionPolicy Bypass -File publish.ps1 -NotesFile notes.md` publishes a release in one step. It raises the version, builds the exe and MSI, writes the MSI's `.sha256` fingerprint, pushes, and creates the GitHub release that installed copies update from.
- Set `SORANIX_DEBUG=1` to open remote debugging on port 9229.

**Mac and Linux:** GitHub Actions builds them (Actions > **Build Mac & Linux** > Run workflow). Tick **Also publish a GitHub Release** to add the `.deb` and AppImage files (and the `.dmg` files, if you also tick **Build for Mac too**) to this version's release. For Spotify to play on Mac, add the castLabs EVS account as the repository secrets `EVS_ACCOUNT_NAME` and `EVS_PASSWD`. On a Mac or Linux machine you can also build locally:

```bash
npm ci
npx electron-builder@26.18.0 --mac     # or --linux; files land in dist/
```

**Project layout**

| Path | What it is |
|---|---|
| `main.js` | Electron main process: windows, the built-in local server on `127.0.0.1:8888`, taskbar buttons |
| `preload.js` | The bridge between the page and Windows |
| `app.js` | The player: Spotify login (PKCE), playback, library, request queue, saved copies |
| `ytm.js` | YouTube Music and SoundCloud modes: service picker, colour themes, library, search, Discover, playback (SoundCloud streams via hls.js in `vendor/`) |
| `ytm-bridge.js`, `ytm-preload.js` | Run inside the hidden YouTube Music window: player control, YouTube Music's own API, ad removal |
| `spf.js`, `spw-preload.js` | Spotify Free: the library through the hidden open.spotify.com web session, sound from YouTube Music |
| `local.js`, `local-tags.js` | Local player: My music, playback of your files, and the tag / cover / lyrics reader |
| `chat.js` | Song comments in IRC style (SoundCloud and YouTube Music) |
| `downloads.js`, `import-dl.js` | Downloads (yt-dlp and ffmpeg) and playlist import |
| `index.html`, `style.css` | Windows and theme |
| `helpers/balance.cs` | The small Windows helper for left/right balance |
| `skin.js` | Classic Winamp skins (.wsz): reads them and dresses every window |
| `helpers/clip.cs` | The small Windows helper that notices copied music links |
| `installer/` | WiX installer definition and build script |
| `electron-builder.yml`, `scripts/vmp-sign.js` | Mac and Linux packaging, and castLabs signing for Mac |
| `.github/workflows/build-mac-linux.yml` | The GitHub Actions build for Mac and Linux |
| `mac-linux.js`, `helpers/voice.swift` | Mac and Linux versions of what the Windows helpers do |
| `scripts/smoke-test.js`, `scripts/feature-test.js` | Start the Mac and Linux builds on GitHub and try their features |
| `icons/` | App icons and the scripts that make them |

## Credits

Electron ([castLabs build with Widevine](https://github.com/castlabs/electron-releases), MIT), [Butterchurn](https://github.com/jberg/butterchurn) and Butterchurn presets (MIT), [hls.js](https://github.com/video-dev/hls.js) (Apache 2.0), [LRCLIB](https://lrclib.net), [MusicBrainz](https://musicbrainz.org), Wikipedia, Deezer API, [Last.fm API](https://www.last.fm/api). Downloads use [yt-dlp](https://github.com/yt-dlp/yt-dlp) (Unlicense) and [FFmpeg](https://ffmpeg.org) (GPL), fetched on first use and not shipped with Soranix.

Thanks to everyone who sent pull requests, including **nowimhere3**, **brandonpierce** and **seegerd89**.

## License

[MIT](LICENSE). Use it, change it, share it; keep the copyright notice and license text with it.

This software is provided "as is", without warranty of any kind.

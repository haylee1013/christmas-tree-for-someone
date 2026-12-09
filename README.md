# 🎄 A Christmas Tree for You

An interactive Christmas tree to share with someone you love. Control it with your hands (through
the camera, using MediaPipe Hand Landmarker) or with a mouse or touch screen.

**The story:** gold particles swirl into a simple tree of small lights on a black night. Draw a
circle in the air (or press **Letter**) and the tree spins and shines, light spirals up and the
star bursts, then a paper envelope opens and your letter types out. When the letter is closed,
fireworks go up, the branches fill out, a string of warm fairy lights switches on from the bottom
up, the star of small lights twinkles, and your photos fly out of the star to hang on the branches. From
then on the photos can be opened one by one.

Plain HTML, CSS, JavaScript and Canvas. There is no build step and nothing to install.

## Make it yours

Edit **`config.js`** only. To keep real names private when the repo is public, copy it to
**`config.local.js`** and edit that copy instead: it is ignored by git and, when present, used in
place of `config.js`.

| Setting | What it does |
| --- | --- |
| `recipient`, `sender` | Names. `{recipient}` / `{sender}` in any text are replaced with them. |
| `title`, `subtitle` | Start-screen text and the browser tab title. |
| `letter` | Greeting, paragraphs, closing and signature of the letter that types itself out. |
| `photos` | 5 `{ src, caption }` entries. Put the files in `photos/` as `photo1.jpg` … `photo5.jpg`. |
| `music`, `musicVolume` | Soft generated chime music (no audio files needed). |

Missing photos are drawn as placeholders, so you can publish first and add pictures later.

## How to play

| Hand gesture | Mouse / touch | What happens |
| --- | --- | --- |
| 🖐️ Swipe an open hand left/right | Drag left/right | The tree turns |
| ⭕ Draw a circle with your index finger | Draw a circle with the mouse or a finger on the screen, or press **Letter** (or `L`) | The tree spins and shines, light spirals up, the star bursts, then an envelope opens and the letter types out |
| ✊ Make a fist | ✕ button, or `Esc` | Closes the letter. The first time, this starts the transformation and the photos arrive |
| ☝️ Move the dot onto a photo, then 🤏 pinch **or** hold still 1.5 s | Tap a photo | The photo flies to the centre (once the photos are on the tree) |
| 🤏 Pinch again (or ✊ fist) | Tap anywhere | The photo goes back |
| 🫶 Two-hand heart (index tips together on top, thumbs together below) | **Hearts** button (or `H`) | Snow turns into floating hearts (do it again to switch back) |

Tap the letter while it types to show it all at once. `M` mutes and `←`/`→` turn the tree.

**Preventing accidental triggers:** the fingertip is smoothed with a One Euro filter. A pose must
hold for several frames before it counts. Each gesture has a cooldown (for example 0.7 s for
pinch and swipe, 4 s for the circle). Pinch uses hysteresis, so it fires once per pinch. A fist
must be held for 0.35 s. The circle only counts with a pointing finger, so open-hand swipes never
trigger it. A photo you just closed won't reopen until the dot leaves it. Gestures are ignored
for 0.6 s after anything opens or closes.

## Privacy

The camera video never leaves the device. Frames go straight from the `<video>` element into
MediaPipe's WebAssembly model, which runs locally in the browser. The only network requests are
for the library, the model file (~8 MB, from Google's CDN) and the fonts. Nothing is recorded or
uploaded. The camera turns on only after the visitor presses **Start with hand gestures**, and the
📷 button turns it off again.

## Try it locally

Hand gestures need a normal browser (Chrome, Edge, Safari or Firefox) with the camera allowed.
Preview panes inside editors and apps often block the camera; then only touch and mouse work.

The camera only works on `https://` or `localhost`, so serve the folder instead of
double-clicking `index.html`:

```powershell
cd C:\path\to\christmas-tree
python -m http.server 8000 --bind 127.0.0.1
```

Then open http://127.0.0.1:8000. Run it from inside this folder. `--bind 127.0.0.1` matters on
Windows, where Python otherwise listens only on IPv6 and `localhost` can refuse the connection. Touch/mouse mode also works straight from the file.

## Publish on GitHub Pages

1. **Create a repository.** On github.com click **New repository**, name it (for example
   `christmas-tree`), set it to **Public** (Pages on a free account needs a public repo), and
   click **Create repository**. Don't add a README; this folder already has one.
2. **Upload the files.** Either:
   - **No git:** on the new repo page click **uploading an existing file**, drag in everything
     in this folder (including the `photos` folder), and click **Commit changes**; or
   - **With git**, from this folder:

     ```powershell
     git init
     git add .
     git commit -m "Christmas tree"
     git branch -M main
     git remote add origin https://github.com/YOUR-USERNAME/christmas-tree.git
     git push -u origin main
     ```
3. **Turn on Pages.** In the repo go to **Settings → Pages**. Under *Build and deployment* choose
   **Source: Deploy from a branch**, **Branch: `main`**, folder **`/ (root)`**, then **Save**.
4. **Wait a minute or two**, then refresh that page. It shows your link:
   `https://YOUR-USERNAME.github.io/christmas-tree/`. The **Actions** tab shows the deploy's progress.
5. **Share the link.** GitHub Pages is served over https, so the camera works on phones and laptops.

To update the tree later, edit the files (on GitHub, the ✏️ pencil icon works) and commit. The
site redeploys by itself within a minute or two.

> Anyone with the link can see the page and the photos in it, and a public repo shows its files
> to everyone. Only add photos you're happy to share.

## Files

```
index.html     page structure
style.css      look and layout (phones and laptops)
config.js      names, letter, photos, captions  ← edit this
app.js         start screen, input, photo viewer, letter, music, hints
tree.js        the 3D particle tree, snow/hearts, fireworks (Canvas 2D)
gestures.js    MediaPipe hand tracking + gesture recognition
photos/        your pictures
tests/         gesture tests (see below)
```

## Tests

- `node tests/gestures.test.js` plays synthetic hands through the gesture engine and checks
  that each gesture fires when it should and stays quiet when it shouldn't (29 checks).
- `tests/browser-sim.js`: open the page, paste the file into the DevTools console and run
  `await sim.runAll()`. It drives the real app with simulated hands: swipe, circle → letter,
  fist → transformation, then hover-glow, hold to open, pinch to close and open, and heart.

Real-camera behaviour depends on lighting and distance. Keep your hand about 40–70 cm from the
camera, with your palm facing it.

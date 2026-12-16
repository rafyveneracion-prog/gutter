# Gutter

A personal, Play Books-style reader for the CBZ/CBR comics you already own, with bubble zoom.
It comes in two versions built from the same code:

- **Phone-only** (no PC needed): a web app on GitHub Pages that keeps your comics on the phone and finds bubbles on the phone. See [Phone-only version](#phone-only-version).
- **PC + phone**: runs on your PC, and you read in any browser, on the PC or on your phone over home Wi-Fi (below).

## Phone-only version

**Try it:** https://rafyveneracion-prog.github.io/gutter/

Install it, then always open Gutter from the Home Screen:

- **iPhone / iPad:** open the address in **Safari**, tap Share (the square with an arrow) › **Add to Home Screen**.
- **Android:** open it in **Chrome**, tap ⋮ › **Add to Home screen** or **Install app**.

- **Add comics** opens the Files app: pick `.cbz` or `.cbr` files from iCloud Drive, Downloads, etc. They're copied into the app and kept on the phone, so they're readable with no connection.
- **Bubbles** are found on the phone by the same AI as the PC version (a smaller copy, about 26 MB, downloaded once with the first comic). It works through a comic in the background, a page every second or so, and you can start reading right away.
- **Fixing bubbles** (✏️ in the reader): tap a bubble for Earlier / Later / Delete right next to it. In **Add bubble**, tap a bubble the AI missed and it's found for you (from the AI's less-sure guesses, or by tracing the bubble's outline); drag to draw a box if it isn't.
- **It learns from your fixes:** which of the AI's guesses to show (bubbles you delete or add move its cut-off) and the reading order you prefer. This applies at once to every page you haven't fixed. See and reset it in Settings › Learning from your fixes.
- Analysis runs while Gutter is open, on any screen. Phones pause web apps in the background, so it picks up where it left off when you return; Gutter keeps the screen on while it works (Settings).
- Library, collections, bookmarks, progress, bubble fixes and settings are all kept on the phone. Nothing is uploaded anywhere, and nothing syncs with the PC version.
- Deleting the Home Screen app deletes its comics. Very large CBR files may not open on a phone (they're read into memory whole); convert them to CBZ.
- Updates: when you open the app online it checks for a new version in the background, and uses it the next time you open it.

### Sharing it

Anyone can use the phone-only version: just send them the address above. Each person gets their own separate copy in their own browser. Their comics and reading data stay on their phone; nobody (including you) can see anyone else's. Gutter has no accounts, ads or tracking, and comes with no comics: everyone reads the files they already have.

Build it yourself with `cd frontend; npm run build:phone` (output in `frontend/dist-phone/`). Every push to `main` rebuilds and republishes it (`.github/workflows/pages.yml`).

## PC + phone version

## Start

Double-click **`start.bat`**. The first run sets everything up (a few minutes, including a ~1 GB download for the bubble AI).
The console then shows two addresses:

- `http://localhost:8000` on this PC
- `https://192.168.x.x:8443` on your phone or tablet (same Wi-Fi), after the one-time setup below. `http://192.168.x.x:8000` also works, but without offline reading.

The first time, Windows Firewall asks whether Python may accept connections. Allow it on **Private networks** so your phone can connect.

Needs: Python 3.12, Node.js, and 7-Zip (for CBR files).

## Using it

| Tab | What it does |
|---|---|
| **Library** | All your comics. Use **Add comics** or drag files onto the page. The ⋮ menu on a cover edits its details, reading direction (manga = right to left), re-analyzes bubbles, or deletes it. |
| **Reading now** | Picks up where you left off, synced between phone and PC. |
| **Search** | Searches title, series and tags, with filters (Unread, In progress, Finished, Manga). |
| **Settings** | Default direction, theme, bubble-mode options, and your phone address. |

### Reader controls
- **Next:** tap the right side, swipe up or left, scroll down, or press → / Space. Manga mirrors left and right.
- **Tap the middle**, or **tap anywhere with two fingers**, to show or hide the toolbars. **Pinch** or Ctrl+scroll to zoom.
- 💬 **Bubble mode** (key **B**) zooms to each speech bubble in reading order. Every swipe or scroll goes to the next bubble, then on to the next page.
- ✏️ **Fix bubbles** corrects a page where the AI got something wrong. Draw missing boxes, delete wrong ones, drag to move or resize, use *Tap order* to tap the bubbles in reading order, or **Earlier/Later** to move one bubble. Your fixes are never overwritten.

### Auto-import folder
In **Settings › Auto-import**, choose a folder on the PC, such as Downloads, and turn it on. New `.cbz` and `.cbr` files that land there, including in subfolders if you allow it, are added to the library by themselves once they've finished downloading. The PC checks every 15 seconds. Files are **copied**: your originals are never moved or deleted. A comic you delete from the library isn't imported again. When you first choose a folder, you decide whether to import the comics already in it or only new ones.

### Bookmarks
Tap the 🔖 at the top of the reader to bookmark the page you're on. The bookmarks button at the bottom lists them with small page pictures: tap one to jump there.

## Offline reading (phones and tablets)

Download comics to a phone or tablet and read them away from home. Progress and bookmarks you make offline are sent to the PC when you're back on your Wi-Fi.

Browsers only let a web app save itself on a secure (https) address, so the PC makes its own private certificate (kept in `backend/data/tls`; the private key never leaves the PC). Each device trusts it **once**. Open **Settings › Offline reading** on the device and follow the steps:

- **Android** (Chrome, Surface Duo): get the certificate, then in the phone's Settings search for **"CA certificate"** and install `Gutter.crt`.
- **iPhone / iPad**: get the certificate in Safari and tap **Allow**. Then go to **Settings › Profile Downloaded › Install**, and turn it on under **Settings › General › About › Certificate Trust Settings**.

Then open `https://<PC address>:8443`, add it to your Home Screen, and always open the app from there. (On iPhone and iPad, Safari can clear a website's saved data after a week without use; Home Screen apps keep theirs.)

To download, tap a comic's ⋯ and choose **Download for offline**, or open a collection and tap **Download all**.

Tip: give the PC a fixed address in your router (a "DHCP reservation"). A device's saved app and downloads belong to the address it was opened at.

## How bubble detection works

After upload, a background job runs a free YOLOv8 speech-bubble model
([ogkalu/comic-speech-bubble-detector-yolov8m](https://huggingface.co/ogkalu/comic-speech-bubble-detector-yolov8m))
on your PC, one page at a time. You can start reading right away, and new pages fill in as it works.
Bubbles are grouped into rows and read left to right (Western) or right to left (manga).

## Development

```powershell
cd backend; .venv\Scripts\python.exe -m pytest -q          # backend tests
cd backend; .venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 0.0.0.0
cd frontend; npm run dev                                   # hot-reload UI on :5173 (proxies /api)
cd frontend; npm run build                                 # rebuild the UI that start.bat serves
cd frontend; npm run build:phone                           # the phone-only version (dist-phone/)
```

Your data (comic files, database, AI model, certificates) lives in `backend/data/`. It is never uploaded (see `.gitignore`).

```
backend/app/     main.py (API + serves UI) · archive.py (CBZ/CBR) · library.py (import)
                 bubbles.py (AI + reading order) · panels.py · jobs.py (background worker) · routes/
frontend/src/    pages/ (Library, ReadingNow, Search, Settings) · reader/ (Reader, BubbleEditor, geometry)
frontend/src/local/  phone-only version: db (on-device storage) · localApi (same calls as the PC's API)
                 archive (CBZ/CBR in the browser) · bubbleWorker (bubble AI + panels) · panels
frontend/models/ the phone version's bubble AI (AGPL-3.0, see its README)
```

## Licence

Copyright © 2026 the Gutter authors.

Gutter is free software: you can redistribute it and/or modify it under the terms of the
[GNU Affero General Public License, version 3](LICENSE), as published by the Free Software Foundation.
It is distributed in the hope that it will be useful, but **without any warranty**; see the licence for details.

The AGPL means that if you run a changed copy of Gutter for other people (including as a website), you must offer them its source code under the same licence. It applies because Gutter's bubble AI, [comic-speech-bubble-detector-yolov8m](https://huggingface.co/ogkalu/comic-speech-bubble-detector-yolov8m) by ogkalu, is built on [Ultralytics YOLOv8](https://github.com/ultralytics/ultralytics), which is AGPL-3.0.

Other parts keep their own licences: ONNX Runtime Web (MIT), node-unrar-js (MIT, with RARLAB's UnRAR), zip.js (BSD-3-Clause), React and React Router (MIT); and, in the PC version, FastAPI, SQLModel, Pillow, PyTorch and 7-Zip. Settings › About in the app lists the credits.

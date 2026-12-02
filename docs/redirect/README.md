# files → unsent

These files are the whole of the `bowo-prasetyo/files` repository, which keeps the old address working after this repository was renamed from `files` to `unsent`. They are kept here so the redirect is versioned with the app; this folder is not part of the app's build.

[Unsent](https://github.com/bowo-prasetyo/unsent) moved from https://bowo-prasetyo.github.io/files/ to https://bowo-prasetyo.github.io/unsent/ when its repository was renamed. This repository only keeps the old address working:

- `index.html` and `404.html` send every old address to the same page at the new one (GitHub Pages serves `404.html` for any path it doesn't have), keeping the query and `#fragment`.
- `sw.js` replaces the old app's service worker, so browsers that installed Unsent for offline use stop showing the old copy: it clears the old app's caches (only those holding pages under `/files/`, since the app at `/unsent/` uses the same cache names), moves open tabs to the new address and unregisters itself.

Published with GitHub Pages: Settings → Pages → Deploy from a branch → `main`, `/ (root)`.

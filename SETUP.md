# Cellar & Pantry: setup

About 20 minutes, done once. Do the Google steps signed in to the **shared home Google account**, because that account owns the Drive folder the app writes to.

Until `config.js` has a client ID, the app runs in "This device" mode: everything works, but data stays on one phone.

## 1. Put the app on GitHub Pages

1. Create a GitHub repository, for example `cellar`. It must be **public** for free GitHub Pages. Only the app code goes in the repo; your inventory lives in Google Drive.
2. Upload every file in this folder (keep the `icons` folder).
3. Repo **Settings → Pages → Build and deployment**: Source "Deploy from a branch", Branch `main`, folder `/ (root)`. Save.
4. After a minute the app is live at `https://YOUR-GITHUB-NAME.github.io/cellar/`. Note this exact address, including the trailing slash.

## 2. Create the Google OAuth client

In https://console.cloud.google.com, signed in as the shared account:

1. Create a project (any name, e.g. "Cellar and Pantry").
2. **APIs & Services → Library**: enable **Google Drive API**.
3. **Google Auth Platform** (older consoles: APIs & Services → OAuth consent screen):
   - Branding: app name "Cellar & Pantry", support email = the shared account.
   - Audience: **External**, leave it in **Testing**, and add the shared account under **Test users**.
   - Data access: add the scope `.../auth/drive.file`. It is a non-sensitive scope, so no Google review is needed.
4. **Clients → Create client → Web application**:
   - Authorized JavaScript origins: `https://YOUR-GITHUB-NAME.github.io`
   - Authorized redirect URIs: `https://YOUR-GITHUB-NAME.github.io/cellar/` (exact match, trailing slash)
   - Copy the **Client ID**.

## 3. Create the API key (for live share links)

1. **APIs & Services → Credentials → Create credentials → API key**.
2. Edit the key:
   - Application restrictions: **Websites**, add `https://YOUR-GITHUB-NAME.github.io/*`
   - API restrictions: **Restrict key → Google Drive API**
3. Copy the key.

Without a key the app still shares lists, but as a frozen text snapshot inside the link instead of a live page.

## 4. Fill in config.js

Edit `config.js` in the repo (GitHub's pencil icon works on a phone):

```js
window.APP_CONFIG = {
  clientId: "1234567890-abc.apps.googleusercontent.com",
  apiKey: "AIza...",
  folderName: "Cellar & Pantry"
};
```

Commit. Pages redeploys in about a minute.

## 5. Each phone

1. Open the GitHub Pages address.
2. Tap **Continue with Google**, choose the shared account, allow access.
3. Install it: Firefox for Android: menu → **Install** (or "Add to Home screen"). Chrome: menu → **Add to Home screen → Install**. Safari on iPhone: Share → **Add to Home Screen**.
4. Sign in on the first phone and add one item before signing in on the second, so both find the same Drive folder.

## How it works

- Drive gets a folder named "Cellar & Pantry" with `inventory.json`, a `photos` folder (compressed JPEGs plus thumbnails) and a `shared-lists` folder. The `drive.file` scope means the app can only see files it created, nothing else in Drive.
- Each phone keeps a full local copy, so it works offline. Changes sync about 1.5 seconds after an edit, every 45 seconds while open, and when you return to the app. Each item and list merges separately and the newest edit wins, so both of you can edit at once.
- Google access tokens last one hour. The app renews them with a quick redirect when you reopen it. If Google wants you to confirm, the sync pill shows **Reconnect**; tap it.
- Shared list links are readable by anyone who has the link, including the thumbnails of inventory items on that list. **Stop sharing** deletes the shared file. Thumbnails that were on a shared list stay link-readable in Drive; delete the item or its photo to remove them.

## Updating the app

Change files in the repo, and bump `CACHE` in `sw.js` (e.g. `cellar-pantry-v2`) so installed copies refresh.

## Troubleshooting

- **redirect_uri_mismatch**: the redirect URI in the OAuth client must match the address bar exactly, including `/cellar/` and the trailing slash. Open the app at that address, not `.../index.html`.
- **"Access blocked" / "app has not completed verification"**: the account signing in is not listed under Test users.
- **Photos missing on the other phone**: the phone that took them must be online to upload. Tap the sync pill on both.
- **Barcode camera does not start**: allow camera permission for the site, or type the number in the scanner sheet.
- **Live share link says unavailable**: check the API key's website restriction matches your GitHub Pages address and the key is limited to Google Drive API, not blocked from it.

# Restage

Turn an After Effects, Premiere Pro or MOGRT template into something anyone can edit in a browser.

Drop in a project, see what was read from it, change the words, images or colours, and download an MP4. No Adobe software, and nothing leaves your computer: the page reads, draws and encodes everything itself.

**[Open the live version](https://sujalpradhan.github.io/restage/)** (use a current Chrome or Edge)

**[Watch the two minute walkthrough](https://sujalpradhan.github.io/restage/docs/walkthrough.mp4)**

![Editing a template in Restage](docs/editor.jpg)

## What it does

- **Open your own project**: `.aep`, `.aet`, `.prproj` or `.mogrt`, alone, with its media, or as a `.zip` or folder. You see each step, what can be edited, what is missing and what will look different.
- **Three finished templates** to start from, one from each kind of source file.
- **Edit by form or by typing** a request such as `change the headline to Summer Sale` or `make it German and vertical`.
- **Reuse one template** across brands, eight languages (including Arabic, Japanese and Hindi) and three shapes: 16:9, 1:1 and 9:16.
- **Checks before export** for text that does not fit, missing legal lines and missing images. Fields the designer locked stay locked.
- **Export one or many** versions as H.264 MP4 with sound.

## Templates

| Template | Source | Length |
|---|---|---|
| Product promo | After Effects project | 25 s |
| Corporate slideshow | Premiere Pro project | 44 s |
| Lower third | Motion Graphics template (.mogrt) | 4 s, adjustable |

These three were tuned by hand. Each lives in `templates/<name>/` with its fields (`manifest.json`), drawing code, timing (`scene.json`), brands and translations (`presets.json`).

## How an upload works

1. `import/` reads the project file in the browser: compositions, layers, keyframes, text, shapes, masks, effects and expressions.
2. It finds what is visible and turns it into named fields, starting with the controls the designer published in a `.mogrt`.
3. `render/` draws the result on a canvas, with expressions run by a small interpreter that cannot reach the page.
4. The editor and the MP4 export are the same as for the built-in templates.

After Effects and Premiere projects only link to their media. Add the pictures, videos and fonts, or upload the whole folder, or placeholders are shown.

What does not carry over exactly: third-party plug-ins, puppet pins, 3D models, and some noise, light and particle effects, which are drawn as look-alikes. Fonts that are not supplied or installed are swapped for a close match. The notes beside each upload list what applies to it.

## Run it locally

Needs Node 22 or newer and Google Chrome. There is nothing to install.

```bash
npm start
```

Then open http://localhost:4173. The local server adds:

- a [REST API](docs/api.html) for saved versions, batches and rendering without a browser window
- open-ended requests such as `make this sound more confident`, when a language model command-line tool is available (settings are listed at the top of `server/ai.js`)

The live version has no server, so it handles direct requests only.

## Tests

```bash
npm test
```

The browser suites need Chrome and ffmpeg. To run the importer over your own folder of projects: `RESTAGE_CORPUS=<folder> node tests/import-corpus.mjs`.

## Limits

- Export uses WebCodecs. It has been tested in Chrome on macOS only.
- Translations are drafts. Have a native speaker review them before publishing.
- Complex-script text uses Noto fonts, so its letter shapes differ from the Latin fonts beside it.

## Credits

The template designs are adapted from free templates by [Mixkit](https://mixkit.co). Their project files and footage are not included. Brands, logos, product images, scenes and music in `library/` were made for this project, and the brands are fictional. See [NOTICE.md](NOTICE.md).

Code is under the [MIT licence](LICENSE).

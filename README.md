# Restage

Turn an After Effects, Premiere Pro or MOGRT template into something anyone can edit in a browser.

Pick a template, change the words, images or colours, and download an MP4. No Adobe software and no upload: the page draws and encodes the video itself.

**[Open the live version](https://sujalpradhan.github.io/restage/)** (use a current Chrome or Edge)

**[Watch the two minute walkthrough](https://sujalpradhan.github.io/restage/docs/walkthrough.mp4)**

![Editing a template in Restage](docs/editor.jpg)

## What it does

- **Three real templates**, one from each kind of source file, rebuilt from the timing and layout inside the original project.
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

Each lives in `templates/<name>/`:

- `manifest.json` lists what can be edited, with limits and locks
- `template.html` and its scripts draw any moment of the video
- `scene.json` holds the timing read from the source project
- `presets.json` holds the brands and translations

A new template is converted once, by a developer, then reused by everyone. `tools/` reads the source files; drawing effects it cannot describe is manual work.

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

The browser suites need Chrome and ffmpeg.

## Limits

- Export uses WebCodecs. It has been tested in Chrome on macOS only.
- Translations are drafts. Have a native speaker review them before publishing.
- Complex-script text uses Noto fonts, so its letter shapes differ from the Latin fonts beside it.

## Credits

The template designs are adapted from free templates by [Mixkit](https://mixkit.co). Their project files and footage are not included. Brands, logos, product images, scenes and music in `library/` were made for this project, and the brands are fictional. See [NOTICE.md](NOTICE.md).

Code is under the [MIT licence](LICENSE).

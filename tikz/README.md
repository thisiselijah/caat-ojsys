# tikz: TikZ → SVG

Draws the ```` ```tikz ```` blocks of the site's Markdown (problem statements, assignment
descriptions, announcements). The site (`web/src/lib/tikz.ts`) sends it a figure and keeps
the SVG it gets back in `web/.tikz-cache/` (`TIKZ_CACHE_DIR`); the Markdown is what is
stored, so the SVGs are a cache: no backup, and one that is missing is drawn again.

- `POST /cgi-bin/render`: the body is the figure, the reply an SVG (200) or TeX's error
  as `LINE: message` and its context (422). See `render.sh`.
- `GET /cgi-bin/health`: 200 when TeX is there.

## The image

About 100 MB: TeX Live 2025 (frozen, so every build gets the same files) with only latex,
dvisvgm and the packages in `preamble.tex`, on a static busybox (`sh`, `httpd`) and the C
library, nothing else. The first build downloads about 60 MB from `TL_REPO` (compose:
`TIKZ_TL_REPO` in `.env`), a mirror of `systems/texlive/2025/tlnet-final`.

## What a figure can do

- Whatever `preamble.tex` loads: TikZ with its common libraries, `tikz-cd`, `pgfplots`,
  `amsmath`/`amssymb`. A figure may `\usetikzlibrary{…}` others that are installed.
- A figure that isn't a `tikzpicture` or `tikzcd` is put inside a `tikzpicture`.
- pdfLaTeX: no Chinese (or other non-ASCII text) in a figure; TeX says so.

## Limits

- TeX runs without shell escape, for at most 20 s, 1 GB of memory, 20 MB a file, in a
  directory of its own under `/tmp` that is removed afterwards.
- Two at a time (`TIKZ_SLOTS`); more get 503 and the site says to try again.
- The container (compose.yaml): user `nobody`, read-only root, `/tmp` in memory (64 MB),
  no capabilities, 64 processes, 1 GB. Its only port is on 127.0.0.1, for the site; in
  production it is on a network of its own, away from the database.
- Who may have TeX run is the site's business: staff, for previews and saving; anyone else
  only for a figure of a saved text.
- `\special` can put anything into the SVG, a `<script>` too. The site refuses such SVGs,
  shows figures only through `<img>`, and serves them with a CSP that runs nothing.

## Trying it

```bash
docker compose up -d --build tikz
printf '%s\n' '\draw[->] (0,0) -- (1,1);' | curl -s --data-binary @- http://127.0.0.1:5070/cgi-bin/render
```

# miniclipextractor

A browser tool that reads numbers from a live camera view and gives you a structured string to copy. The default extract type is a Green Line consist: the lead car and the trailing car.

1. Open the site and choose what to extract.
2. Start the camera and allow access.
3. Point at the lead car's number until it locks, then at the trailing car's number.
4. Check the result, then copy the output or save the screenshots.

```json
{"type":"green_line_consist","lead":{"car":"3850","model":"Type 8"},"trailing":{"car":"3672","model":"Type 7"},"capturedAt":"2026-12-26T13:25:32-07:00"}
```

The first car read is the lead car; a button on the result swaps them. A car with no number is `null`, and a number typed or corrected by hand has `"edited":true`.

Text is read on the device with PaddleOCR models. Video and screenshots are never uploaded, and screenshots are lost when the page closes.

## Develop

```sh
npm install
npm run dev
npm test
```

Browsers only open the camera on `https` or `localhost`, so a phone can't use the dev server's plain `http` network address.

## Change what is extracted

- Car number ranges: `GREEN_LINE_FLEET` in `src/extract/greenLine.ts`, from [Wikipedia's fleet table](https://en.wikipedia.org/wiki/MBTA_Green_Line).
- New extract type: add an `ExtractType` (`src/extract/types.ts`) and list it in `src/extract/index.ts`.
- Storing captures: `Capture` in `src/capture.ts` holds the values and screenshots together.

## Deploy

`.github/workflows/site.yml` publishes to GitHub Pages on every push to `main`. This needs **Settings > Pages > Source** set to **GitHub Actions** once.

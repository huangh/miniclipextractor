# miniclipextractor

A browser tool that reads text from a live camera view and gives you JSON to copy. It runs entirely in the browser: there is no server, and video and screenshots are never uploaded. The text reader (PaddleOCR models) is downloaded from the site itself, then runs on the device.

Choose what to extract, start the camera, and point it at the target. The result shows the screenshot it came from, and you can correct the text before copying. Screenshots are lost when the page closes unless you save them.

**All text** (default) lists each section of text in view, from top to bottom. Neighbouring lines of similar size count as one section.

```json
["Riverside Cafe", "Open daily from 7:30 am until 4:00 pm.", "Coffee", "$3.50"]
```

**MBTA Green Line consist** reads the lead car's number, then the trailing car's, and locks each once it is certain. A car with no number is `null`, and a number typed or corrected by hand has `"edited":true`.

```json
{"type":"green_line_consist","lead":{"car":"3850","model":"Type 8"},"trailing":{"car":"3672","model":"Type 7"},"capturedAt":"2026-12-26T13:25:32-07:00"}
```

## Develop

```sh
npm install
npm run dev
npm test
```

Browsers only open the camera on `https` or `localhost`, so a phone can't use the dev server's plain `http` network address.

## Change what is extracted

- Extract types are settings in `src/extract/configs.ts`; the first is the default. Another set of numbers, such as a different fleet, only needs a new entry there. The Green Line ranges come from [Wikipedia's fleet table](https://en.wikipedia.org/wiki/MBTA_Green_Line).
- Storing captures: `Capture` in `src/capture.ts` holds the results and screenshots together.

## Deploy

`.github/workflows/site.yml` publishes to GitHub Pages on every push to `main`. This needs **Settings > Pages > Source** set to **GitHub Actions** once.

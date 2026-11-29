# Real-world test corpus

Sample files supplied by the project owner, used by `src/corpus.test.ts`
(unit tests) and `e2e/corpus.spec.ts` (browser tests). Synthetic fixtures
test the cases we thought of; these test files as people actually have them.

**Do not edit these files.** Tests compare against their exact contents.

## Contents

| Folder | Files | What they exercise |
| --- | --- | --- |
| `pdf/` | 12 PDFs | PDF 2.0 features (UTF-8 text strings, a header after a text preamble, incremental save, page-level output intents, images with unusual bit depths), bookmarks, multi-page documents |
| `xlsx/` | 18 workbooks | Dates and times, numbers stored as text (ZIP codes, prices), merged cells, hidden rows and columns, frozen panes, protected sheets, multiple sheets, a 32,000-row sheet |
| `photos/` | 3 full photos | Real progressive JPEGs with ICC colour profiles (decode, resize, convert) |
| `camera/` | 13 camera photos | EXIF from 13 digital cameras (1998–2001) in both byte orders, EXIF thumbnails (JPEG and uncompressed TIFF), comments, IPTC, maker blocks, a JFXX thumbnail |
| `photos/headers/` | 13 header slices | The first bytes (up to the image data) of 13 large photos, for size, format and metadata checks without storing about 42 MB of pixels. The `.jpg-head` extension keeps them from being mistaken for viewable images. |

## Where they come from

As far as we can tell (the files were supplied without source notes):

- **`pdf/PDF 2.0 *.pdf`, `pdf/Simple PDF 2.0 file.pdf`, `pdf/pdf20-utf8-test.pdf`**:
  appear to be the PDF Association's PDF 2.0 example files
  (github.com/pdf-association/pdf20examples), published for testing PDF software.
- **`photos/`**: Unsplash photos (the file names carry the photographer and photo
  ID), used under the Unsplash License, which allows free use including copying.
- **`camera/`**: the well-known exif.org sample images, as collected in public
  EXIF test suites (e.g. the exif-samples repository). Licence not stated by
  the original source.
- **`xlsx/adult.xlsx`**: the UCI "Adult" (census income) dataset, licensed CC BY 4.0
  (Becker & Kohavi, 1996, UCI Machine Learning Repository).
- **Everything else** (`pdf/index*.pdf`, `invoicesample.pdf`, `magic.pdf`,
  `somatosensory.pdf` and the other workbooks): origin unknown. The workbooks
  contain made-up sample data. Remove any file here whose owner objects.

## What they don't cover

The Unsplash photos have no EXIF, and the camera photos predate GPS and are
all upright (orientation 1). Phone photos (iPhone HEIC/JPEG, Android JPEG)
with GPS and a rotated orientation are still needed to test those paths
against real files.

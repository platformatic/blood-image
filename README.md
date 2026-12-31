# blood-image

Decode, resize and encode images in Node.js. It wraps [`image`](https://github.com/anomalyco/blood/tree/dev/pkg/image), the image package of the [Blood](https://github.com/anomalyco/blood) language, as a native addon built with [napi-blood](https://github.com/platformatic/napi-blood).

- Reads and writes PNG, JPEG, WebP, GIF, BMP, QOI and PPM.
- Resizes with Lanczos3, or with filters that match Pillow's output.
- Works on plain RGBA pixels in a `Buffer`, so it combines with anything else that does.
- Refuses images over a pixel limit before decoding them.
- No system libraries: the codecs are part of the addon.

> **Status:** experimental. Blood is pre-alpha.

## Install

```sh
npm install blood-image
```

Prebuilt binaries are provided for Linux x64 (glibc) and macOS arm64. On other platforms, [build from source](#build-from-source).

## Usage

```js
const { readFileSync, writeFileSync } = require('node:fs')
const { probe, convert, decode, resize, encode } = require('blood-image')

const photo = readFileSync('photo.png')

probe(photo)
// { format: 'png', width: 2000, height: 1500, channels: 3, hasAlpha: false }

// A JPEG thumbnail 400 pixels wide, in one call.
writeFileSync('thumb.jpg', convert(photo, { format: 'jpeg', width: 400, quality: 80 }))

// The same in steps, with access to the pixels in between.
const image = decode(photo)            // { width, height, data }
image.data[3] = 0                      // RGBA, four bytes per pixel
const small = resize(image, { width: 400 })
writeFileSync('thumb.webp', encode(small, { format: 'webp' }))
```

The package is CommonJS and also loads with `import`. TypeScript declarations are included.

## API

`probe`, `decode`, `encode`, `resize` and `convert` are synchronous and run on the calling thread. Each has an asynchronous form with the same arguments, described in [Asynchronous functions](#asynchronous-functions).

Encoded input may be a `Buffer`, a `TypedArray` or an `ArrayBuffer`. An image is an object `{ width, height, data }`, where `data` holds `width * height * 4` bytes of straight (not premultiplied) RGBA, rows top to bottom. Functions that return an image return `data` as a `Buffer`.

### `probe(input, [options])`

Reads the header, without decoding the pixels, and returns `{ format, width, height, channels, hasAlpha }`. `channels` is what the file stores, 1 to 4. A header that reads well does not prove that the rest of the file does.

| Option | Default | |
| --- | --- | --- |
| `maxPixels` | `32_000_000` | Refuse images with more pixels than this. |

### `decode(input, [options])`

Decodes to an image. Takes the same `maxPixels` option. An animated GIF or WebP gives its first frame.

### `encode(image, [options])`

Encodes an image and returns a `Buffer`.

| Option | Default | |
| --- | --- | --- |
| `format` | `'png'` | `'png'`, `'jpeg'`, `'webp'`, `'gif'`, `'bmp'`, `'qoi'` or `'ppm'`. |
| `quality` | `80` | JPEG quality, 1 to 100. Ignored by the other formats. |
| `chromaSubsampling` | `'4:2:0'` | JPEG only: `'4:2:0'` or `'4:4:4'`. |
| `background` | none | `'#rrggbb'` or `0xRRGGBB`. Composites the image onto this color first. |

What each encoder writes:

| Format | Output |
| --- | --- |
| PNG | 8-bit RGB when every pixel is opaque, otherwise 8-bit RGBA. |
| JPEG | Baseline. Alpha is dropped; set `background` to composite instead. |
| WebP | Lossless only. At most 16,384 pixels per side. |
| GIF | One frame, exact colors. Fails with `ERR_IMAGE_UNSUPPORTED` when the image has more than 256 colors or partial transparency; it does not quantize. |
| BMP | 32-bit BGRA with an alpha mask. |
| QOI | RGBA. |
| PPM | Binary P6. Alpha is dropped. |

### `resize(image, options)`

Returns a new image. Give `width`, `height` or both. With one, the other keeps the aspect ratio. With both, the image is stretched to exactly that size; there is no cropping or letterboxing.

| Option | Default | |
| --- | --- | --- |
| `width`, `height` | | Target size in pixels. |
| `filter` | `'lanczos3'` | See below. |
| `maxPixels` | `32_000_000` | Refuse a result with more pixels than this. |

`'lanczos3'` keeps full precision until both passes are done. The other filters, `'nearest'`, `'box'`, `'bilinear'`, `'hamming'`, `'bicubic'`, `'lanczos'`, `'mks2013'` and `'mks2021'`, match Pillow 13's RGBA resampling including its rounding, and are limited to 32 million pixels on either side whatever `maxPixels` says.

### `convert(input, [options])`

Decodes, resizes if `width` or `height` is given, and encodes, without the pixels crossing into JavaScript. Takes the options of `decode`, `resize` and `encode`, and returns a `Buffer`.

### Asynchronous functions

`probeAsync`, `decodeAsync`, `encodeAsync`, `resizeAsync` and `convertAsync` take the same arguments as the functions above and return a `Promise` for the same result. The work runs on a thread of the libuv pool, so the event loop keeps running.

```js
const { convertAsync } = require('blood-image')

const thumbnail = await convertAsync(photo, { width: 400, format: 'jpeg' })
```

- The input is copied before the call returns, so you can reuse or change the buffer afterwards.
- Errors reject the promise, bad arguments included.
- The pool has four threads by default. Set `UV_THREADPOOL_SIZE` before Node.js starts to change it.

### Errors

Wrong argument types throw a `TypeError`. Problems with the image throw an `ImageError` with one of these codes. The asynchronous functions reject with the same errors.

| `code` | Meaning |
| --- | --- |
| `ERR_IMAGE_MALFORMED` | The data is damaged, truncated, or not an image in a known format. |
| `ERR_IMAGE_UNSUPPORTED` | The format or a feature of the file is not supported, or the encoder cannot represent the image. |
| `ERR_IMAGE_PIXEL_LIMIT` | The image or the resize result is over `maxPixels`. `err.width` and `err.height` hold the refused size. |

## Limits

- `maxPixels` cannot be raised above 67,108,864 (a 268 MB raster), the largest the image package handles.
- The synchronous functions block the event loop for as long as they run. Use the asynchronous ones for large images on a server.
- The input, and the pixels of `decode`, `resize` and `encode`, cross the JavaScript boundary as copies. `convert` avoids the copies of the pixels. The asynchronous functions copy their input and their result too.
- No EXIF rotation, color profile or gamma handling, and no metadata is kept. Pixels are 8 bits per channel; 16-bit PNG samples are reduced.
- No lossy WebP output, no animation output, no AVIF, TIFF, HEIC or SVG.
- No cropping, rotation, blur or other image operations beyond resizing and compositing onto a flat color.
- There are no prebuilt binaries for Windows, Linux arm64, musl or Intel Macs.

## Build from source

You need Node.js 22.13 or later, a C compiler, and the Blood toolchain:

```sh
curl -fsSLO https://github.com/anomalyco/blood/raw/HEAD/tools/install/install.sh && sh install.sh --version 0.0.26
export PATH="$HOME/.blood/bin:$PATH"

npm install
blood pkg fetch
npm run build
npm test
```

`blood pkg fetch` downloads the `image` package pinned in `package.lock`. `npm run build` compiles `src/lib.blood` to `blood-image.<platform>.node` and generates `binding.js`, the loader that `index.js` wraps.

## Benchmark

`npm run bench` makes a 400-pixel-wide JPEG thumbnail of a 2000 x 1500 picture, from a JPEG and from a PNG source, with blood-image and with [sharp](https://sharp.pixelplumbing.com) held to one thread. The picture is synthetic, and the two libraries do not do identical work (sharp also handles color profiles and metadata), so treat the result as an indication.

## How it works

- `src/lib.blood` exports five functions with napi-blood's derives, each in a synchronous and an asynchronous form. `image` is pure Blood with no capabilities and no C code.
- Native functions declare their failures as an `ImageError` enum. napi-blood throws each variant with its own `code`, and `index.js` rethrows it as the JavaScript `ImageError` class.
- `src/napi_generated.blood` is the Node-API registration, generated by `napi-blood build`. It is committed; do not edit it.
- `napi/` is the napi-blood runtime, vendored by `napi-blood new`.
- `index.js` validates arguments and options.

## Releasing

See [RELEASING.md](RELEASING.md).

## License

MIT

'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')

const {
  probe, decode, encode, resize, convert,
  probeAsync, decodeAsync, encodeAsync, resizeAsync, convertAsync,
  ImageError, formats, filters
} = require('..')

// A gradient with a few flat areas, opaque unless `alpha` is set.
function gradient (width, height, alpha = false) {
  const data = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4
      data[at] = Math.round(x * 255 / Math.max(1, width - 1))
      data[at + 1] = Math.round(y * 255 / Math.max(1, height - 1))
      data[at + 2] = (x + y) % 2 === 0 ? 40 : 200
      data[at + 3] = alpha && x < width / 2 ? 0 : 255
    }
  }
  return { width, height, data }
}

// Few enough colors for a GIF palette.
function blocks (width, height) {
  const colors = [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [0, 0, 0, 0]]
  const data = Buffer.alloc(width * height * 4)
  for (let i = 0; i < width * height; i++) data.set(colors[(i + Math.floor(i / width)) % colors.length], i * 4)
  return { width, height, data }
}

function maxDelta (a, b) {
  assert.equal(a.length, b.length)
  let max = 0
  for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]))
  return max
}

test('lossless formats round-trip every pixel', () => {
  const image = gradient(37, 23, true)
  for (const format of ['png', 'webp', 'bmp', 'qoi']) {
    const bytes = encode(image, { format })
    assert.ok(Buffer.isBuffer(bytes), format)
    const back = decode(bytes)
    assert.equal(back.width, 37, format)
    assert.equal(back.height, 23, format)
    assert.deepEqual(back.data, image.data, format)
    assert.equal(probe(bytes).format, format)
  }
})

test('GIF round-trips an image that fits a palette and refuses one that does not', () => {
  const image = blocks(16, 9)
  const back = decode(encode(image, { format: 'gif' }))
  assert.equal(back.width, 16)
  assert.equal(back.height, 9)
  // RGB behind a fully transparent pixel is not kept; compare what is visible.
  for (let i = 0; i < image.data.length; i += 4) {
    assert.equal(back.data[i + 3], image.data[i + 3])
    if (image.data[i + 3] !== 0) assert.deepEqual(back.data.subarray(i, i + 3), image.data.subarray(i, i + 3))
  }
  assert.throws(() => encode(gradient(64, 64), { format: 'gif' }), { name: 'ImageError', code: 'ERR_IMAGE_UNSUPPORTED' })
})

test('PPM keeps the colors and drops alpha', () => {
  const image = gradient(9, 5)
  const back = decode(encode(image, { format: 'ppm' }))
  assert.deepEqual(back.data, image.data)
})

test('JPEG is close to the source and quality changes the size', () => {
  const smooth = { width: 64, height: 48, data: Buffer.alloc(64 * 48 * 4) }
  for (let y = 0; y < 48; y++) {
    for (let x = 0; x < 64; x++) smooth.data.set([x * 4, y * 5, 128, 255], (y * 64 + x) * 4)
  }
  const high = encode(smooth, { format: 'jpeg', quality: 95, chromaSubsampling: '4:4:4' })
  const low = encode(smooth, { format: 'jpeg', quality: 10 })
  assert.ok(low.length < high.length)
  const info = probe(high)
  assert.deepEqual(info, { format: 'jpeg', width: 64, height: 48, channels: 3, hasAlpha: false })
  const back = decode(high)
  assert.ok(maxDelta(back.data, smooth.data) <= 8, `delta ${maxDelta(back.data, smooth.data)}`)
})

test('background composites transparent pixels before encoding', () => {
  const image = { width: 2, height: 1, data: Buffer.from([10, 20, 30, 0, 10, 20, 30, 255]) }
  const kept = decode(encode(image, { format: 'ppm' }))
  assert.deepEqual([...kept.data], [10, 20, 30, 255, 10, 20, 30, 255])
  for (const background of ['#ff8000', 0xff8000]) {
    const flat = decode(encode(image, { format: 'png', background }))
    assert.deepEqual([...flat.data], [255, 128, 0, 255, 10, 20, 30, 255])
  }
})

test('probe reads the header without decoding', () => {
  const png = encode(gradient(300, 200, true))
  assert.deepEqual(probe(png), { format: 'png', width: 300, height: 200, channels: 4, hasAlpha: true })
  assert.deepEqual(probe(new Uint8Array(png)), probe(png))
  assert.deepEqual(probe(png.buffer.slice(png.byteOffset, png.byteOffset + png.length)), probe(png))
})

test('resize scales pixels with every filter', () => {
  const image = gradient(40, 20)
  for (const filter of filters) {
    const out = resize(image, { width: 20, height: 10, filter })
    assert.equal(out.width, 20, filter)
    assert.equal(out.height, 10, filter)
    assert.equal(out.data.length, 20 * 10 * 4, filter)
    // Opaque in, opaque out.
    for (let i = 3; i < out.data.length; i += 4) assert.equal(out.data[i], 255, filter)
  }
  // A flat opaque color stays exactly that color at any size.
  const flat = { width: 8, height: 8, data: Buffer.alloc(8 * 8 * 4) }
  for (let i = 0; i < flat.data.length; i += 4) flat.data.set([77, 150, 3, 255], i)
  const isFlat = (out) => out.data.every((v, i) => v === flat.data[i % 4])
  assert.ok(isFlat(resize(flat, { width: 3, height: 5 })))
  assert.ok(isFlat(resize(flat, { width: 30, height: 50, filter: 'bicubic' })))
})

test('resize keeps the aspect ratio when one side is missing', () => {
  const image = gradient(40, 20)
  assert.deepEqual(sizeOf(resize(image, { width: 10 })), [10, 5])
  assert.deepEqual(sizeOf(resize(image, { height: 40 })), [80, 40])
  assert.deepEqual(sizeOf(resize(image, { height: 1 })), [2, 1])
  assert.deepEqual(sizeOf(resize(gradient(100, 1), { width: 10 })), [10, 1])
})

function sizeOf (image) {
  return [image.width, image.height]
}

test('convert decodes, resizes and encodes in one call', () => {
  const png = encode(gradient(120, 80))
  const thumb = convert(png, { format: 'jpeg', width: 60, quality: 70 })
  assert.deepEqual(probe(thumb), { format: 'jpeg', width: 60, height: 40, channels: 3, hasAlpha: false })

  const webp = convert(png, { format: 'webp' })
  assert.deepEqual(decode(webp), decode(png))

  // The same steps done by hand give the same bytes.
  const byHand = encode(resize(decode(png), { width: 30, height: 30, filter: 'bilinear' }), { format: 'png' })
  assert.deepEqual(convert(png, { width: 30, height: 30, filter: 'bilinear' }), byHand)
})

test('accepts pixels in a Uint8Array or Uint8ClampedArray', () => {
  const image = gradient(5, 4)
  const png = encode(image)
  assert.deepEqual(encode({ ...image, data: new Uint8Array(image.data) }), png)
  assert.deepEqual(encode({ ...image, data: new Uint8ClampedArray(image.data) }), png)
})

test('bad image data is an error, not a crash', () => {
  const malformed = { name: 'ImageError', code: 'ERR_IMAGE_MALFORMED' }
  const bad = (fn) => assert.throws(fn, (err) => {
    assert.ok(err instanceof ImageError)
    assert.match(err.code, /^ERR_IMAGE_(MALFORMED|UNSUPPORTED)$/)
    return true
  })
  bad(() => decode(Buffer.alloc(0)))
  bad(() => decode(Buffer.from('this is not an image at all, just some text')))
  bad(() => probe(Buffer.from([1, 2, 3])))
  bad(() => convert(Buffer.alloc(64, 0xff)))

  // Truncated and corrupted files of every format.
  const image = gradient(33, 17, true)
  for (const format of formats) {
    const good = encode(format === 'gif' ? blocks(33, 17) : image, { format })
    for (const cut of [1, 8, Math.floor(good.length / 2), good.length - 1]) {
      try {
        decode(good.subarray(0, cut))
      } catch (err) {
        assert.ok(err instanceof ImageError, `${format} cut at ${cut}: ${err}`)
      }
    }
    for (let seed = 0; seed < 40; seed++) {
      const noisy = Buffer.from(good)
      for (let k = 0; k < 4; k++) noisy[(seed * 7919 + k * 104729) % noisy.length] ^= 1 << ((seed + k) % 8)
      try {
        decode(noisy)
      } catch (err) {
        assert.ok(err instanceof ImageError, `${format} seed ${seed}: ${err}`)
      }
    }
  }
  assert.throws(() => decode(encode(image).subarray(0, 20)), malformed)
})

test('the pixel limit stops large images before they are decoded', () => {
  const png = encode(gradient(100, 50))
  const limit = (fn) => assert.throws(fn, { name: 'ImageError', code: 'ERR_IMAGE_PIXEL_LIMIT' })
  limit(() => decode(png, { maxPixels: 4999 }))
  limit(() => probe(png, { maxPixels: 4999 }))
  limit(() => convert(png, { maxPixels: 4999 }))
  assert.equal(decode(png, { maxPixels: 5000 }).width, 100)
  assert.throws(() => decode(png, { maxPixels: 10 }), (err) => err.width === 100 && err.height === 50)

  // A resize result is held to the same limit.
  limit(() => resize(gradient(10, 10), { width: 1000, height: 1000, maxPixels: 10000 }))
  limit(() => resize(gradient(10, 10), { width: 1000, height: 1000, maxPixels: 10000, filter: 'bilinear' }))
  limit(() => convert(png, { width: 1000, maxPixels: 100000 }))
  // By default, so is anything over 32 million pixels.
  limit(() => resize(gradient(10, 10), { width: 8000, height: 8000 }))
})

test('arguments are validated', () => {
  const image = gradient(2, 2)
  const type = (fn, message) => assert.throws(fn, { name: 'TypeError', message })
  type(() => decode('nope'), 'input must be a Buffer, a TypedArray or an ArrayBuffer')
  type(() => probe(null), /input must be/)
  type(() => decode(Buffer.alloc(1), 5), 'options must be an object')
  type(() => decode(Buffer.alloc(1), { maxPixels: 0 }), /maxPixels must be an integer between 1 and 67108864/)
  type(() => decode(Buffer.alloc(1), { maxPixels: 1e9 }), /maxPixels must be/)
  type(() => encode(null), 'image must be an object')
  type(() => encode({ width: 2, height: 2 }), /image.data must be a Buffer/)
  type(() => encode({ width: 2, data: image.data }), 'image.width and image.height are required')
  type(() => encode({ width: 0, height: 2, data: image.data }), /image.width must be an integer/)
  type(() => encode({ width: 3, height: 2, data: image.data }), /must hold 3 x 2 RGBA pixels \(24 bytes\), got 16 bytes/)
  type(() => encode({ width: 2, height: 2, data: new Uint16Array(16) }), /image.data must be a Buffer/)
  type(() => encode(image, { format: 'tiff' }), /format must be one of/)
  type(() => encode(image, { quality: 0 }), /quality must be an integer between 1 and 100/)
  type(() => encode(image, { chromaSubsampling: '4:2:2' }), /chromaSubsampling must be one of/)
  type(() => encode(image, { background: 'white' }), /background must be/)
  type(() => resize(image), 'width or height is required')
  type(() => resize(image, { width: 1.5 }), /width must be an integer/)
  type(() => resize(image, { width: 2, filter: 'cubic' }), /filter must be one of/)
  type(() => convert(Buffer.alloc(1), { height: -1 }), /height must be an integer/)
})

test('the asynchronous functions give the same results as the synchronous ones', async () => {
  const image = gradient(64, 48, true)
  const png = encode(image)
  assert.deepEqual(await encodeAsync(image), png)
  assert.deepEqual(await probeAsync(png), probe(png))
  assert.deepEqual(await decodeAsync(png), decode(png))
  assert.deepEqual(await resizeAsync(image, { width: 16 }), resize(image, { width: 16 }))
  const options = { width: 20, format: 'jpeg', quality: 70, background: '#ffffff' }
  assert.deepEqual(await convertAsync(png, options), convert(png, options))
})

test('asynchronous calls return before the work is done and can overlap', async () => {
  const image = gradient(200, 150)
  const png = encode(image)
  let ticks = 0
  const pending = Promise.all(Array.from({ length: 32 }, (_, i) => convertAsync(png, { width: 20 + i, format: 'jpeg' })))
  assert.ok(pending instanceof Promise)
  setImmediate(() => ticks++)
  const results = await pending
  assert.equal(ticks, 1)
  results.forEach((bytes, i) => assert.equal(probe(bytes).width, 20 + i))
})

test('an asynchronous call works on a copy of the pixels', async () => {
  const image = gradient(32, 32)
  const expected = encode(image)
  const pending = encodeAsync(image)
  image.data.fill(0)
  assert.deepEqual(await pending, expected)
})

test('the asynchronous functions reject where the synchronous ones throw', async () => {
  const png = encode(gradient(100, 50))
  await assert.rejects(decodeAsync(png.subarray(0, 20)), (err) => {
    assert.ok(err instanceof ImageError)
    assert.equal(err.code, 'ERR_IMAGE_MALFORMED')
    assert.match(err.message, /^decode: /)
    return true
  })
  await assert.rejects(encodeAsync(gradient(64, 64), { format: 'gif' }), { name: 'ImageError', code: 'ERR_IMAGE_UNSUPPORTED' })
  await assert.rejects(probeAsync(png, { maxPixels: 10 }), { name: 'ImageError', code: 'ERR_IMAGE_PIXEL_LIMIT', width: 100, height: 50 })
  await assert.rejects(resizeAsync(gradient(10, 10), { width: 8000, height: 8000 }), { code: 'ERR_IMAGE_PIXEL_LIMIT', width: 8000, height: 8000 })
  await assert.rejects(convertAsync(png, { width: 1000, maxPixels: 100000 }), { code: 'ERR_IMAGE_PIXEL_LIMIT' })
  // Bad arguments reject too, instead of throwing from the call.
  await assert.rejects(decodeAsync('nope'), { name: 'TypeError', message: 'input must be a Buffer, a TypedArray or an ArrayBuffer' })
  await assert.rejects(resizeAsync(gradient(2, 2)), { name: 'TypeError', message: 'width or height is required' })
})

test('errors keep their message and the refused size', () => {
  const png = encode(gradient(100, 50))
  assert.throws(() => decode(png, { maxPixels: 10 }), {
    name: 'ImageError',
    code: 'ERR_IMAGE_PIXEL_LIMIT',
    message: 'decode: 100 x 50 pixels is over the limit',
    width: 100,
    height: 50
  })
  assert.throws(() => decode(Buffer.from('not an image')), (err) => {
    assert.match(err.message, /^decode: the image (data is malformed or not a known format|or the requested output is not supported)$/)
    return true
  })
})

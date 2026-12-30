'use strict'

const binding = require('./binding.js')

const FORMATS = ['png', 'jpeg', 'webp', 'gif', 'bmp', 'qoi', 'ppm']
const FILTERS = ['lanczos3', 'nearest', 'box', 'bilinear', 'hamming', 'bicubic', 'lanczos', 'mks2013', 'mks2021']
const SUBSAMPLING = ['4:2:0', '4:4:4']

const DEFAULT_MAX_PIXELS = 32_000_000
// The largest raster the image package handles at all.
const MAX_PIXELS = 67_108_864

class ImageError extends Error {
  constructor (code, message, size) {
    super(message)
    this.name = 'ImageError'
    this.code = code
    if (size) {
      this.width = size.width
      this.height = size.height
    }
  }
}

function objectOf (options) {
  if (options === undefined) return {}
  if (options === null || typeof options !== 'object') {
    throw new TypeError('options must be an object')
  }
  return options
}

function oneOf (name, value, allowed, fallback) {
  if (value === undefined) return fallback
  if (!allowed.includes(value)) {
    throw new TypeError(`${name} must be one of ${allowed.map((v) => `'${v}'`).join(', ')}`)
  }
  return value
}

function integerOf (name, value, min, max, fallback) {
  if (value === undefined) return fallback
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new TypeError(`${name} must be an integer between ${min} and ${max}`)
  }
  return value
}

function bytesOf (name, value) {
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return value
  throw new TypeError(`${name} must be a Buffer, a TypedArray or an ArrayBuffer`)
}

function maxPixelsOf (options) {
  return integerOf('maxPixels', options.maxPixels, 1, MAX_PIXELS, DEFAULT_MAX_PIXELS)
}

function sizeOf (name, value) {
  return integerOf(name, value, 1, 0xffffffff, 0)
}

// -1 means "leave the pixels alone".
function backgroundOf (value) {
  if (value === undefined) return -1
  if (Number.isInteger(value) && value >= 0 && value <= 0xffffff) return value
  if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) return parseInt(value.slice(1), 16)
  throw new TypeError("background must be a '#rrggbb' string or an integer between 0 and 0xffffff")
}

function encodeOptions (options) {
  return {
    format: oneOf('format', options.format, FORMATS, 'png'),
    quality: integerOf('quality', options.quality, 1, 100, 80),
    subsample: oneOf('chromaSubsampling', options.chromaSubsampling, SUBSAMPLING, '4:2:0') === '4:2:0',
    background: backgroundOf(options.background)
  }
}

function imageOf (image) {
  if (image === null || typeof image !== 'object') throw new TypeError('image must be an object')
  const width = integerOf('image.width', image.width, 1, 0xffffffff)
  const height = integerOf('image.height', image.height, 1, 0xffffffff)
  if (width === undefined || height === undefined) {
    throw new TypeError('image.width and image.height are required')
  }
  const data = image.data
  if (!ArrayBuffer.isView(data) || data.BYTES_PER_ELEMENT !== 1) {
    throw new TypeError('image.data must be a Buffer, a Uint8Array or a Uint8ClampedArray')
  }
  if (data.length !== width * height * 4) {
    throw new TypeError(`image.data must hold ${width} x ${height} RGBA pixels (${width * height * 4} bytes), got ${data.length} bytes`)
  }
  return { width, height, data }
}

function fail (code, what, limitWidth, limitHeight) {
  if (code === 1) throw new ImageError('ERR_IMAGE_MALFORMED', `${what}: the image data is malformed or not a known format`)
  if (code === 3) {
    throw new ImageError(
      'ERR_IMAGE_PIXEL_LIMIT',
      `${what}: ${limitWidth} x ${limitHeight} pixels is over the limit`,
      { width: limitWidth, height: limitHeight }
    )
  }
  throw new ImageError('ERR_IMAGE_UNSUPPORTED', `${what}: the image or the requested output is not supported`)
}

// Native results end with a status byte; see src/lib.blood.
function payloadOf (result, what) {
  const end = result.length - 1
  const code = result[end]
  if (code === 0) return result.subarray(0, end)
  if (code === 3 && result.length === 9) fail(3, what, result.readUInt32LE(0), result.readUInt32LE(4))
  fail(code, what)
}

function rasterOf (result, what) {
  const payload = payloadOf(result, what)
  const end = payload.length - 8
  return {
    width: payload.readUInt32LE(end),
    height: payload.readUInt32LE(end + 4),
    data: payload.subarray(0, end)
  }
}

function probe (input, options) {
  bytesOf('input', input)
  const info = binding.probe(input, maxPixelsOf(objectOf(options)))
  if (info.status !== 0) fail(info.status, 'probe', info.limit_width, info.limit_height)
  return {
    format: info.format,
    width: info.width,
    height: info.height,
    channels: info.channels,
    hasAlpha: info.has_alpha
  }
}

function decode (input, options) {
  bytesOf('input', input)
  return rasterOf(binding.decode(input, maxPixelsOf(objectOf(options))), 'decode')
}

function encode (image, options) {
  const { width, height, data } = imageOf(image)
  const { format, quality, subsample, background } = encodeOptions(objectOf(options))
  return payloadOf(binding.encode(width, height, data, format, quality, subsample, background), 'encode')
}

// The missing side of a resize, keeping the aspect ratio.
function fitted (have, otherHave, otherWant) {
  return Math.min(0xffffffff, Math.max(1, Math.round(have * otherWant / otherHave)))
}

function resize (image, options) {
  const source = imageOf(image)
  options = objectOf(options)
  let width = sizeOf('width', options.width)
  let height = sizeOf('height', options.height)
  if (width === 0 && height === 0) throw new TypeError('width or height is required')
  const filter = oneOf('filter', options.filter, FILTERS, 'lanczos3')
  const maxPixels = maxPixelsOf(options)
  if (width === 0) width = fitted(source.width, source.height, height)
  if (height === 0) height = fitted(source.height, source.width, width)
  return rasterOf(binding.resize(source.width, source.height, source.data, width, height, filter, maxPixels), 'resize')
}

function convert (input, options) {
  bytesOf('input', input)
  options = objectOf(options)
  const { format, quality, subsample, background } = encodeOptions(options)
  const result = binding.convert(
    input,
    maxPixelsOf(options),
    sizeOf('width', options.width),
    sizeOf('height', options.height),
    oneOf('filter', options.filter, FILTERS, 'lanczos3'),
    format,
    quality,
    subsample,
    background
  )
  return payloadOf(result, 'convert')
}

module.exports = { probe, decode, encode, resize, convert, ImageError, formats: FORMATS, filters: FILTERS }
module.exports.default = module.exports

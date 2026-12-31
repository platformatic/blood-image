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

// Native failures carry a code and a message; see src/lib.blood.
function failed (err, what) {
  if (typeof err.code !== 'string' || !err.code.startsWith('ERR_IMAGE_')) return err
  const size = err.code === 'ERR_IMAGE_PIXEL_LIMIT' ? /^(\d+) x (\d+) /.exec(err.message) : null
  return new ImageError(
    err.code,
    `${what}: ${err.message}`,
    size ? { width: Number(size[1]), height: Number(size[2]) } : undefined
  )
}

// Runs a native call, synchronous or not, and turns its failure into an ImageError.
function run (what, call, finish) {
  let result
  try {
    result = call()
  } catch (err) {
    throw failed(err, what)
  }
  if (!(result instanceof Promise)) return finish(result)
  return result.then(finish, (err) => { throw failed(err, what) })
}

const same = (value) => value

function infoOf (info) {
  return {
    format: info.format,
    width: info.width,
    height: info.height,
    channels: info.channels,
    hasAlpha: info.has_alpha
  }
}

function probeWith (native, input, options) {
  bytesOf('input', input)
  const maxPixels = maxPixelsOf(objectOf(options))
  return run('probe', () => native(input, maxPixels), infoOf)
}

function decodeWith (native, input, options) {
  bytesOf('input', input)
  const maxPixels = maxPixelsOf(objectOf(options))
  return run('decode', () => native(input, maxPixels), same)
}

function encodeWith (native, image, options) {
  const { width, height, data } = imageOf(image)
  const { format, quality, subsample, background } = encodeOptions(objectOf(options))
  return run('encode', () => native(width, height, data, format, quality, subsample, background), same)
}

// The missing side of a resize, keeping the aspect ratio.
function fitted (have, otherHave, otherWant) {
  return Math.min(0xffffffff, Math.max(1, Math.round(have * otherWant / otherHave)))
}

function resizeWith (native, image, options) {
  const source = imageOf(image)
  options = objectOf(options)
  let width = sizeOf('width', options.width)
  let height = sizeOf('height', options.height)
  if (width === 0 && height === 0) throw new TypeError('width or height is required')
  const filter = oneOf('filter', options.filter, FILTERS, 'lanczos3')
  const maxPixels = maxPixelsOf(options)
  if (width === 0) width = fitted(source.width, source.height, height)
  if (height === 0) height = fitted(source.height, source.width, width)
  return run('resize', () => native(source.width, source.height, source.data, width, height, filter, maxPixels), same)
}

function convertWith (native, input, options) {
  bytesOf('input', input)
  options = objectOf(options)
  const { format, quality, subsample, background } = encodeOptions(options)
  const maxPixels = maxPixelsOf(options)
  const width = sizeOf('width', options.width)
  const height = sizeOf('height', options.height)
  const filter = oneOf('filter', options.filter, FILTERS, 'lanczos3')
  return run('convert', () => native(input, maxPixels, width, height, filter, format, quality, subsample, background), same)
}

const probe = (input, options) => probeWith(binding.probe, input, options)
const decode = (input, options) => decodeWith(binding.decode, input, options)
const encode = (image, options) => encodeWith(binding.encode, image, options)
const resize = (image, options) => resizeWith(binding.resize, image, options)
const convert = (input, options) => convertWith(binding.convert, input, options)

// The asynchronous forms reject where the synchronous ones throw, bad arguments included.
const probeAsync = async (input, options) => probeWith(binding.probe_async, input, options)
const decodeAsync = async (input, options) => decodeWith(binding.decode_async, input, options)
const encodeAsync = async (image, options) => encodeWith(binding.encode_async, image, options)
const resizeAsync = async (image, options) => resizeWith(binding.resize_async, image, options)
const convertAsync = async (input, options) => convertWith(binding.convert_async, input, options)

module.exports = {
  probe,
  decode,
  encode,
  resize,
  convert,
  probeAsync,
  decodeAsync,
  encodeAsync,
  resizeAsync,
  convertAsync,
  ImageError,
  formats: FORMATS,
  filters: FILTERS
}
module.exports.default = module.exports

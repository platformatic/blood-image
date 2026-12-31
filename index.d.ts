/** Formats that can be both decoded and encoded. */
export type Format = 'png' | 'jpeg' | 'webp' | 'gif' | 'bmp' | 'qoi' | 'ppm'

/**
 * `lanczos3` keeps full precision through both passes. The others match
 * Pillow's RGBA resampling, including its byte rounding.
 */
export type Filter =
  | 'lanczos3' | 'nearest' | 'box' | 'bilinear' | 'hamming' | 'bicubic' | 'lanczos' | 'mks2013' | 'mks2021'

export type Bytes = ArrayBufferView | ArrayBuffer

/** Straight (not premultiplied) RGBA pixels, four bytes each, rows top to bottom. */
export interface Image {
  width: number
  height: number
  data: Uint8Array | Uint8ClampedArray
}

export interface DecodedImage {
  width: number
  height: number
  data: Buffer
}

export interface ImageInfo {
  format: Format
  width: number
  height: number
  /** Channels stored in the file, 1 to 4. Decoding always yields 4. */
  channels: number
  hasAlpha: boolean
}

export interface LimitOptions {
  /**
   * Refuse images, and resize results, with more pixels than this.
   * Default: `32_000_000`. Maximum: `67_108_864`.
   */
  maxPixels?: number
}

export interface EncodeOptions {
  /** Default: `'png'`. */
  format?: Format
  /** JPEG quality, 1 to 100. Default: `80`. Ignored by the other formats. */
  quality?: number
  /** JPEG chroma subsampling. Default: `'4:2:0'`. */
  chromaSubsampling?: '4:2:0' | '4:4:4'
  /**
   * Composite onto this color before encoding, as `'#rrggbb'` or `0xRRGGBB`.
   * Without it, JPEG and PPM drop the alpha channel and keep the colors behind it.
   */
  background?: string | number
}

export interface ResizeOptions extends LimitOptions {
  /** Target width. When omitted, derived from `height`, keeping the aspect ratio. */
  width?: number
  /** Target height. When omitted, derived from `width`, keeping the aspect ratio. */
  height?: number
  /** Default: `'lanczos3'`. */
  filter?: Filter
}

export interface ConvertOptions extends EncodeOptions, ResizeOptions {}

/** Thrown when an image cannot be read, written or resized. */
export declare class ImageError extends Error {
  code: 'ERR_IMAGE_MALFORMED' | 'ERR_IMAGE_UNSUPPORTED' | 'ERR_IMAGE_PIXEL_LIMIT'
  /** The refused size, for `ERR_IMAGE_PIXEL_LIMIT`. */
  width?: number
  height?: number
}

/** Reads the format and size from the header, without decoding the pixels. */
export declare function probe(input: Bytes, options?: LimitOptions): ImageInfo

/** Decodes an image to RGBA pixels. Animated GIF and WebP give their first frame. */
export declare function decode(input: Bytes, options?: LimitOptions): DecodedImage

/** Encodes RGBA pixels. */
export declare function encode(image: Image, options?: EncodeOptions): Buffer

/** Resizes RGBA pixels. With both `width` and `height` the image is stretched to fit. */
export declare function resize(image: Image, options: ResizeOptions): DecodedImage

/** Decodes, optionally resizes, and encodes in one call. */
export declare function convert(input: Bytes, options?: ConvertOptions): Buffer

/** Like `probe`, on a thread of the libuv pool. Errors reject the promise. */
export declare function probeAsync(input: Bytes, options?: LimitOptions): Promise<ImageInfo>

/** Like `decode`, on a thread of the libuv pool. Errors reject the promise. */
export declare function decodeAsync(input: Bytes, options?: LimitOptions): Promise<DecodedImage>

/** Like `encode`, on a thread of the libuv pool. Errors reject the promise. */
export declare function encodeAsync(image: Image, options?: EncodeOptions): Promise<Buffer>

/** Like `resize`, on a thread of the libuv pool. Errors reject the promise. */
export declare function resizeAsync(image: Image, options: ResizeOptions): Promise<DecodedImage>

/** Like `convert`, on a thread of the libuv pool. Errors reject the promise. */
export declare function convertAsync(input: Bytes, options?: ConvertOptions): Promise<Buffer>

export declare const formats: readonly Format[]
export declare const filters: readonly Filter[]

'use strict'

// Makes a 400-pixel-wide JPEG thumbnail of a 2000 x 1500 picture with
// blood-image and with sharp, from a JPEG source and from a PNG source.
// Run with `npm run bench` after `npm run build`.
//
// The picture is synthetic (smooth gradients with some noise), and sharp is
// held to one thread, as blood-image runs on the calling thread.

const sharp = require('sharp')

const { encode, convert } = require('..')

sharp.concurrency(1)
sharp.cache(false)

function picture (width, height) {
  const data = Buffer.alloc(width * height * 4)
  let seed = 1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      const noise = (seed >> 16) % 24
      const at = (y * width + x) * 4
      data[at] = Math.min(255, Math.floor(x * 255 / width) + noise)
      data[at + 1] = Math.min(255, Math.floor(y * 255 / height) + noise)
      data[at + 2] = Math.min(255, Math.floor(128 + 100 * Math.sin((x + y) / 90)) + noise)
      data[at + 3] = 255
    }
  }
  return { width, height, data }
}

async function measure (fn) {
  for (let i = 0; i < 3; i++) await fn()
  const iterations = 20
  const start = process.hrtime.bigint()
  for (let i = 0; i < iterations; i++) await fn()
  return Number(process.hrtime.bigint() - start) / 1e6 / iterations
}

async function main () {
  const source = picture(2000, 1500)
  const inputs = {
    jpeg: encode(source, { format: 'jpeg', quality: 90 }),
    png: encode(source, { format: 'png' })
  }
  for (const [format, input] of Object.entries(inputs)) {
    console.log(`${format} source, ${input.length} bytes`)
    const contenders = {
      'blood-image': () => convert(input, { format: 'jpeg', width: 400, quality: 80 }),
      sharp: () => sharp(input).resize({ width: 400 }).jpeg({ quality: 80 }).toBuffer()
    }
    for (const [name, fn] of Object.entries(contenders)) {
      console.log(`  ${name.padEnd(12)} ${(await measure(fn)).toFixed(1).padStart(7)} ms per thumbnail`)
    }
  }
}

main()

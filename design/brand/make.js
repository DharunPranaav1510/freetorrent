// Draws the app icon from the logo in src/ui/kit.js. After changing the logo, run:
//   npx electron design/brand/make.js
// It writes:
//   assets/icon.svg, src/ui/icon.svg   the icon, for looking at and for dialogs
//   assets/icon.icns                   the icon that goes into the app
//   design/brand/sign*.svg             the sign alone, in orange and in white, for use outside the app
//   design/brand/Undertow.icon         the icon in layers, for Apple's Icon Composer (macOS 26 and newer).
//                                      Not in assets/: the packager would find it there, and then needs Xcode.

import { app, BrowserWindow, nativeImage } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LOGO } from '../../src/ui/kit.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const write = async (file, data) => {
  await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true })
  await fs.writeFile(path.join(root, file), data)
}

// The wave that cuts the U goes on to both sides. Below it the orange is deeper.
const SEA = 'M-91 516.2C-40.7 507.9 9.7 467.9 60 436.3C110.3 404.7 160.7 389.1 211 405.2C261.3 421.2 311.7 465.1 362 492.7C412.3 520.4 462.7 525.1 513 502.3C563.3 479.4 613.7 434.4 664 412.4C714.3 390.4 764.7 396.7 815 424.9C865.3 453.2 915.7 496.7 966 511.8C1016.3 526.8 1066.7 509.8 1117 477.8V1100H-91z'
// Apple's shape for Mac icons: 824 wide in a picture of 1024, with corners that begin to bend slowly.
const TILE = 'M383.4 100H640.6C722.2 100 763 100 806.9 113.9C854.9 131.3 892.7 169.1 910.1 217.1C924 261 924 301.8 924 383.4V640.6C924 722.2 924 763 910.1 806.9C892.7 854.9 854.9 892.7 806.9 910.1C763 924 722.2 924 640.6 924H383.4C301.8 924 261 924 217.1 910.1C169.1 892.7 131.3 854.9 113.9 806.9C100 763 100 722.2 100 640.6V383.4C100 301.8 100 261 113.9 217.1C131.3 169.1 169.1 131.3 217.1 113.9C261 100 301.8 100 383.4 100z'
const AIR = ['#ff9a3d', '#ff7c1f']
const WATER = ['#ff6b00', '#f25500']
const FOAM = ['#ffffff', '#ffeadb']
const NIGHT = ['#3b3632', '#1d1b1a'] // Above the water, on Macs that show dark icons.

const fade = (id, from, to, [first, last]) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="${from}" x2="0" y2="${to}"><stop stop-color="${first}"/><stop offset="1" stop-color="${last}"/></linearGradient>`
const svg = inside => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">\n${inside}\n</svg>\n`
const air = fade('air', 100, 512, AIR)
const water = fade('water', 400, 924, WATER)
const foam = fade('foam', 420, 806, FOAM)

// The U has room around it. In the smallest icons it fills more, to stay readable.
const move = scale => `transform="translate(${+(512 - 512 * scale).toFixed(2)} ${+(502 - 498 * scale).toFixed(2)}) scale(${scale})"`
const ROOMY = move(0.88)
const FULL = move(1)
const drawn = place => svg(`<defs>${air}${water}${foam}<filter id="depth" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="14" stdDeviation="16" flood-color="#a83200" flood-opacity="0.32"/></filter><clipPath id="tile"><path d="${TILE}"/></clipPath></defs>
<g clip-path="url(#tile)"><path d="M100 100h824v824H100z" fill="url(#air)"/><path ${place} d="${SEA}" fill="url(#water)"/></g>
<g ${place} filter="url(#depth)"><path d="${LOGO[0]}" fill="#ffffff"/><path d="${LOGO[1]}" fill="url(#foam)"/></g>`)
const sign = colour => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="246 190 532 616" width="532" height="616" fill="${colour}">${LOGO.map(part => `<path d="${part}"/>`).join('')}</svg>\n`
const icon = drawn(ROOMY)
const small = drawn(FULL)

// For macOS 26 the layers fill the whole picture, and the system cuts the corners and adds the depth.
const whole = inside => svg(`<g transform="translate(-124.27 -124.27) scale(1.24272)"><g ${ROOMY}>${inside}</g></g>`)
// In a dark icon the U stays white and the sea orange. Left to itself, macOS would make the U orange too.
const srgb = hex => `srgb:${[1, 3, 5].map(at => (parseInt(hex.slice(at, at + 2), 16) / 255).toFixed(5)).join(',')},1.00000`
const inDark = value => ({ appearance: 'dark', value })
const white = { 'fill-specializations': [inDark({ solid: srgb('#ffffff') })] }
const layered = {
  'fill-specializations': [{ value: { 'linear-gradient': AIR.map(srgb) } }, inDark({ 'linear-gradient': NIGHT.map(srgb) })],
  groups: [
    {
      layers: [{ ...white, 'image-name': 'u-low.svg', name: 'Under water' }, { ...white, 'image-name': 'u-top.svg', name: 'Above water' }],
      shadow: { kind: 'neutral', opacity: 0.35 },
      translucency: { enabled: false, value: 0.5 }
    },
    {
      layers: [{ glass: false, 'image-name': 'sea.svg', name: 'Sea' }],
      shadow: { kind: 'none', opacity: 0.5 },
      translucency: { enabled: false, value: 0.5 }
    }
  ],
  'supported-platforms': { squares: ['macOS'] }
}

const SIZES = [['ic04', 16], ['ic05', 32], ['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024]]

async function draw (sizes) {
  const window = new BrowserWindow({ show: false })
  await window.loadURL('data:text/html,<title>Icon</title>')
  const pictures = await window.webContents.executeJavaScript(`(async () => {
    const [large, small] = await Promise.all(${JSON.stringify([icon, small].map(encodeURIComponent))}.map(async code => {
      const image = new Image()
      image.src = 'data:image/svg+xml,' + code
      await image.decode()
      return image
    }))
    return ${JSON.stringify(sizes)}.map(size => {
      const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size })
      // The tile's edges lie on whole pixels, so they are sharp.
      const edge = Math.floor(size * 100 / 1024)
      const scale = (size - 2 * edge) / 824
      canvas.getContext('2d').drawImage(size > 32 ? large : small, edge - 100 * scale, edge - 100 * scale, 1024 * scale, 1024 * scale)
      return canvas.toDataURL('image/png').split(',')[1]
    })
  })()`)
  return new Map(sizes.map((size, i) => [size, Buffer.from(pictures[i], 'base64')]))
}

/** macOS shows noise for a PNG in the two smallest places. They want each colour
 *  by itself, packed: a number under 128 says how many bytes follow, and a higher
 *  one how often the next byte is repeated. */
function argb (png) {
  const pixels = nativeImage.createFromBuffer(png).toBitmap() // Blue, green, red, alpha.
  const packed = [Buffer.from('ARGB')]
  for (const colour of [3, 2, 1, 0]) {
    const line = []
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = pixels[i + 3]
      line.push(colour === 3 ? alpha : alpha ? Math.min(255, Math.round(pixels[i + colour] * 255 / alpha)) : 0)
    }
    for (let at = 0; at < line.length;) {
      let same = 1
      while (same < 130 && line[at + same] === line[at]) same++
      if (same >= 3) {
        packed.push(Buffer.from([same + 125, line[at]]))
        at += same
        continue
      }
      const start = at++
      while (at < line.length && at - start < 128 && !(line[at] === line[at + 1] && line[at] === line[at + 2])) at++
      packed.push(Buffer.from([at - start - 1, ...line.slice(start, at)]))
    }
  }
  return Buffer.concat(packed)
}

function icns (pictures) {
  const part = (name, data) => {
    const head = Buffer.alloc(8)
    head.write(name, 'latin1')
    head.writeUInt32BE(data.length + 8, 4)
    return Buffer.concat([head, data])
  }
  return part('icns', Buffer.concat(SIZES.map(([name, size]) => part(name, /^ic0[45]$/.test(name) ? argb(pictures.get(size)) : pictures.get(size)))))
}

app.whenReady().then(async () => {
  await Promise.all([
    write('assets/icon.svg', icon),
    write('src/ui/icon.svg', icon),
    write('design/brand/sign.svg', sign(WATER[0])),
    write('design/brand/sign-white.svg', sign('#ffffff')),
    write('design/brand/Undertow.icon/icon.json', `${JSON.stringify(layered, null, 2)}\n`),
    write('design/brand/Undertow.icon/Assets/sea.svg', whole(`<defs>${water}</defs><path d="${SEA}" fill="url(#water)"/>`)),
    write('design/brand/Undertow.icon/Assets/u-top.svg', whole(`<path d="${LOGO[0]}" fill="#ffffff"/>`)),
    write('design/brand/Undertow.icon/Assets/u-low.svg', whole(`<defs>${foam}</defs><path d="${LOGO[1]}" fill="url(#foam)"/>`)),
    write('assets/icon.icns', icns(await draw([...new Set(SIZES.map(([, size]) => size))])))
  ])
  console.log('Drew the icon.')
  app.quit()
}).catch(err => {
  console.error(err)
  app.exit(1)
})

// Draws the app icon from the logo in src/ui/kit.js. After changing the logo, run:
//   npx electron design/brand/make.js
// It writes:
//   assets/icon.svg, src/ui/icon.svg   the icon, for looking at and for dialogs
//   assets/icon.icns                   the icon that goes into the app
//   design/brand/Undertow.icon         the same in layers, for Apple's Icon Composer (macOS 26 and newer).
//                                      Not in assets/: the packager would find it there, and then needs Xcode.

import { app, BrowserWindow } from 'electron'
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
const SEA = 'M60 436.3C110.3 404.7 160.7 389.1 211 405.2C261.3 421.2 311.7 465.1 362 492.7C412.3 520.4 462.7 525.1 513 502.3C563.3 479.4 613.7 434.4 664 412.4C714.3 390.4 764.7 396.7 815 424.9C865.3 453.2 915.7 496.7 966 511.8V964H60z'
const AIR = ['#ff9130', '#ff7414']
const WATER = ['#ff6b00', '#ee4e00']
const FOAM = ['#ffffff', '#ffeadb']

const fade = (id, from, to, [first, last]) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="${from}" x2="0" y2="${to}"><stop stop-color="${first}"/><stop offset="1" stop-color="${last}"/></linearGradient>`
const svg = inside => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">\n${inside}\n</svg>\n`
const air = fade('air', 100, 512, AIR)
const water = fade('water', 400, 924, WATER)
const foam = fade('foam', 420, 806, FOAM)

// Apple's grid: a square of 824 in a picture of 1024.
const icon = svg(`<defs>${air}${water}${foam}<clipPath id="tile"><rect x="100" y="100" width="824" height="824" rx="186"/></clipPath></defs>
<g clip-path="url(#tile)"><path d="M100 100h824v824H100z" fill="url(#air)"/><path d="${SEA}" fill="url(#water)"/></g>
<path d="${LOGO[0]}" fill="#ffffff"/>
<path d="${LOGO[1]}" fill="url(#foam)"/>`)

// For macOS 26 the layers fill the whole picture, and the system cuts the corners and adds the glass.
const whole = inside => svg(`<g transform="translate(-124.27 -124.27) scale(1.24272)">${inside}</g>`)
const channel = hex => [1, 3, 5].map(at => (parseInt(hex.slice(at, at + 2), 16) / 255).toFixed(5)).join(',')
const layered = {
  fill: { 'linear-gradient': AIR.map(hex => `srgb:${channel(hex)},1.00000`) },
  groups: [
    {
      layers: [{ 'image-name': 'u-low.svg', name: 'Under water' }, { 'image-name': 'u-top.svg', name: 'Above water' }],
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

const SIZES = [['icp4', 16], ['icp5', 32], ['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024]]

async function draw (sizes) {
  const window = new BrowserWindow({ show: false })
  await window.loadURL('data:text/html,<title>Icon</title>')
  const pictures = await window.webContents.executeJavaScript(`(async () => {
    const image = new Image()
    image.src = 'data:image/svg+xml,' + ${JSON.stringify(encodeURIComponent(icon))}
    await image.decode()
    return ${JSON.stringify(sizes)}.map(size => {
      const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size })
      canvas.getContext('2d').drawImage(image, 0, 0, size, size)
      return canvas.toDataURL('image/png').split(',')[1]
    })
  })()`)
  return new Map(sizes.map((size, i) => [size, Buffer.from(pictures[i], 'base64')]))
}

function icns (pictures) {
  const part = (name, data) => {
    const head = Buffer.alloc(8)
    head.write(name, 'latin1')
    head.writeUInt32BE(data.length + 8, 4)
    return Buffer.concat([head, data])
  }
  return part('icns', Buffer.concat(SIZES.map(([name, size]) => part(name, pictures.get(size)))))
}

app.whenReady().then(async () => {
  await Promise.all([
    write('assets/icon.svg', icon),
    write('src/ui/icon.svg', icon),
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

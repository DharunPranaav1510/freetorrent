// Recognises a network by its router's hardware address. macOS hides the Wi-Fi
// name from apps that can't see your location, but not this.

import { execFile } from 'node:child_process'
import os from 'node:os'

/** Asks macOS's own network store. Empty if it can't answer. */
function scutil (script) {
  return new Promise(resolve => {
    const child = execFile('/usr/sbin/scutil', [], { timeout: 4000 }, (err, out) => resolve(err ? '' : out))
    child.stdin?.on('error', () => {}) // There is none if the Mac couldn't start it.
    child.stdin?.end(`${script}\nquit\n`)
  })
}

const SERVICE = /State:\/Network\/Service\/[^/\s]+\/IPv4/g

export const serviceKeys = text => [...new Set(text.match(SERVICE))]

/** The router's address, such as "f0:09:0d:12:34:56", or null. Wi-Fi comes first.
 *  Without it, a cable counts, as on a Mac that has no Wi-Fi or has it off. */
export function routerOf (text, wifi) {
  let cable = null
  for (const part of text.split(/^<dictionary>/m)) {
    const device = part.match(/^\s*InterfaceName : (\S+)/m)?.[1]
    const address = part.match(/^\s*ARPResolvedHardwareAddress : ([0-9a-f:]{11,17})\s*$/mi)?.[1]?.toLowerCase()
    if (!device || !address) continue
    if (device === wifi) return address
    if (/^en\d+$/.test(device)) cable ??= address // Not a VPN, which is "utun".
  }
  return cable
}

/** The device name of the Mac's Wi-Fi, such as "en0". Null if there is none, or
 *  if the Mac calls it something else in its own language. */
export function wifiDevice (text) {
  return text.match(/Hardware Port: Wi-Fi\s+Device: (\S+)/)?.[1] ?? null
}

let wifi = null

/** Which network the Mac is on, or null if there is none or it isn't known. */
export async function currentNetwork () {
  if (process.platform !== 'darwin') return null
  wifi ??= wifiDevice(await new Promise(resolve => execFile('/usr/sbin/networksetup', ['-listallhardwareports'], { timeout: 4000 }, (err, out) => resolve(err ? '' : out))))
  // A VPN is a service of its own, so the networks below it are looked up too.
  const keys = serviceKeys(await scutil('list State:/Network/Service/[^/]+/IPv4'))
  return keys.length ? routerOf(await scutil(keys.map(key => `show ${key}`).join('\n')), wifi) : null
}

/** Changes as soon as the Mac joins, leaves or swaps a network. Cheap to ask. */
export function addresses () {
  return Object.entries(os.networkInterfaces())
    .flatMap(([name, list]) => list.filter(one => !one.internal && one.family === 'IPv4').map(one => `${name} ${one.address}`))
    .sort().join()
}

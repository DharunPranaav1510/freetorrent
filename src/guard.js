// Checks on everything the page sends to main.js, and on what may be opened.
// Nothing here needs Electron, so the tests can run it in plain Node.

import path from 'node:path'

const MOST_FILES = 1_000_000

/** An error whose message is meant to be read by the person using the app. */
export class AppError extends Error {
  constructor (message, code, id) {
    super(message)
    this.code = code
    this.id = id
  }
}

export const isId = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value)
export const isIndex = value => Number.isSafeInteger(value) && value >= 0 && value < MOST_FILES
export const isIndexes = value => Array.isArray(value) && value.length <= MOST_FILES && value.every(isIndex)
export const isText = (value, most) => typeof value === 'string' && value.length <= most

// The home network isn't here, because only main.js can tell which one it is.
const SETTINGS = {
  dir: value => isText(value, 4096),
  downLimit: isAmount,
  upLimit: isAmount,
  maxActive: isAmount,
  ratio: isAmount,
  router: isSwitch,
  awake: isSwitch,
  careful: isSwitch,
  log: isSwitch
}

// Number fields in the page send what was typed, as text.
function isAmount (value) { return Number.isFinite(value) || isText(value, 32) }
function isSwitch (value) { return typeof value === 'boolean' }

/** The settings the page may change, or null if anything else is in there. */
export function pageSettings (changes) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return null
  const entries = Object.entries(changes)
  return entries.every(([key, value]) => Object.hasOwn(SETTINGS, key) && SETTINGS[key](value)) ? Object.fromEntries(entries) : null
}

const UNKNOWN = 'That didn’t work. Try again.'
const PERMISSION = 'macOS didn’t give Undertow permission. Allow it in System Settings, under Privacy & Security, Files and Folders.'
const FROM_THE_SYSTEM = {
  ENOSPC: 'The disk is full. Free up some space, then try again.',
  EDQUOT: 'The disk is full. Free up some space, then try again.',
  EACCES: PERMISSION,
  EPERM: PERMISSION,
  EROFS: 'That disk is read-only.',
  ENOENT: 'That file or folder is missing.'
}

/** What the page is told about an error. Technical text never gets this far. */
export function forPage (err) {
  if (err instanceof AppError) return { message: err.message, code: err.code, id: err.id }
  return { message: FROM_THE_SYSTEM[err?.code] || UNKNOWN }
}

/** An error the engine sent. Its own codes are plain words like "gone". Anything
 *  else, such as ENOENT, comes from the system and has a technical message. */
export function fromEngine ({ message, code, id }) {
  if (typeof code === 'string' && /^[a-z][A-Za-z0-9]*$/.test(code)) return new AppError(message, code, isId(id) ? id : undefined)
  return Object.assign(new Error(message), { code })
}

// Files that macOS, or an app that comes with it or is common on it, runs or
// follows when they are opened.
const RUNS = new Set(`
  app command tool sh bash zsh csh ksh fish terminal term scpt scptd applescript osax action workflow shortcut
  pkg mpkg dmg prefpane saver kext plugin qlgenerator mobileconfig configprofile inetloc fileloc webloc url
  jar jnlp py pyc pyw rb pl jse exe msi bat cmd com scr vbs vbe ps1 lnk reg hta
`.trim().split(/\s+/))

/** True if opening this file could run a program, rather than just show it. */
export function canRun (file, mode = 0) {
  const ext = path.extname(file.trim()).slice(1).toLowerCase()
  if (ext) return RUNS.has(ext)
  return (mode & 0o111) !== 0 // Terminal runs these.
}

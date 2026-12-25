// Runs in the player's page before its own scripts, to be able to look and listen.
const { contextBridge } = require('electron')

contextBridge.executeInMainWorld({
  func: () => {
    const test = window.test = { shown: 0, at: null, errors: [], asked: [] }
    addEventListener('error', event => test.errors.push(event.message))
    addEventListener('unhandledrejection', event => test.errors.push(String(event.reason?.message ?? event.reason)))
    const fetch = window.fetch
    window.fetch = async (...args) => {
      const answer = await fetch(...args)
      const url = String(args[0]?.url ?? args[0])
      if (/\/video\?/.test(url)) test.encoder = answer.headers.get('X-Encoder')
      return answer
    }
    const make = BaseAudioContext.prototype.createAnalyser
    BaseAudioContext.prototype.createAnalyser = function (...args) { return test.analyser ??= make.apply(this, args) }
    addEventListener('DOMContentLoaded', () => {
      const video = document.querySelector('#video')
      const next = video.requestVideoFrameCallback
      const seen = (now, frame) => { test.shown++; test.at = frame.mediaTime; next.call(video, seen) }
      next.call(video, seen)
    })
    test.state = () => {
      const video = document.querySelector('#video')
      return { at: video.currentTime, paused: video.paused, ready: video.readyState, seeking: video.seeking, shown: test.shown, shownAt: test.at, dialog: document.querySelector('dialog')?.innerText.replace(/\s+/g, ' ').trim() ?? null, button: document.querySelector('.main-key')?.dataset.glyph, waiting: document.querySelector('.main-key')?.classList.contains('waiting') }
    }
    /** What is on now, very small: enough to tell whether it is the right moment in the right colours. */
    test.picture = () => {
      const video = document.querySelector('#video')
      if (!video.videoWidth) return null
      const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 36 })
      const pen = canvas.getContext('2d', { willReadFrequently: true })
      pen.imageSmoothingQuality = 'high'
      pen.drawImage(video, 0, 0, 64, 36)
      return { at: test.at, dots: [...pen.getImageData(0, 0, 64, 36).data] }
    }
    /** The loudest tone, in hertz. Zero if it is quiet. */
    test.tone = () => {
      const { analyser } = test
      if (!analyser) return 0
      const levels = new Float32Array(analyser.frequencyBinCount)
      analyser.getFloatFrequencyData(levels)
      let top = 0
      levels.forEach((level, n) => { if (level > levels[top]) top = n })
      return levels[top] < -60 ? 0 : Math.round(top * analyser.context.sampleRate / analyser.fftSize)
    }
  }
})

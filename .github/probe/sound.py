# Temporary: other ways to start the sound again, to compare.
import sys
f = 'src/player/ui/sound.js'
s = open(f).read()
start = s.index('  async resume () {')
end = s.index('  restSoon () {')
ways = {
  'as-is': None,
  'clock': '''  async resume () {
    clearTimeout(this.resting)
    clearTimeout(this.retry)
    const { context } = this
    const before = context.currentTime
    this.retry = setTimeout(() => {
      if (this.video.paused || context.currentTime > before) return
      if (context.state === 'running') context.suspend().catch(() => {})
      this.resume().catch(() => {})
    }, 1000)
    await context.resume()
  }

''',
  'once': '''  async resume () {
    clearTimeout(this.resting)
    clearTimeout(this.retry)
    const { context } = this
    const before = context.currentTime
    this.retry = setTimeout(async () => {
      if (this.video.paused || context.currentTime > before) return
      await Promise.race([context.suspend().catch(() => {}), new Promise(done => setTimeout(done, 1000))])
      if (!this.video.paused) this.resume().catch(() => {})
    }, 4000)
    await context.resume()
  }

'''
}
way = ways[sys.argv[1]]
if way: open(f, 'w').write(s[:start] + way + s[end:])

# Temporary: other ways to start the sound again, to compare.
import sys
f = 'src/player/ui/sound.js'
s = open(f).read()
start = s.index('  async resume () {')
end = s.index('  restSoon () {')
ways = {'three': '  async resume () {\n    clearTimeout(this.resting)\n    clearTimeout(this.retry)\n    const { context } = this\n    const before = context.currentTime\n    this.retry = setTimeout(async () => {\n      if (this.video.paused || context.currentTime > before) return\n      if (!this.video.paused) this.resume().catch(() => {})\n    }, 3000)\n    await context.resume()\n  }\n\n', 'six': '  async resume () {\n    clearTimeout(this.resting)\n    clearTimeout(this.retry)\n    const { context } = this\n    const before = context.currentTime\n    this.retry = setTimeout(async () => {\n      if (this.video.paused || context.currentTime > before) return\n      if (!this.video.paused) this.resume().catch(() => {})\n    }, 6000)\n    await context.resume()\n  }\n\n', 'stop': '  async resume () {\n    clearTimeout(this.resting)\n    clearTimeout(this.retry)\n    const { context } = this\n    const before = context.currentTime\n    this.retry = setTimeout(async () => {\n      if (this.video.paused || context.currentTime > before) return\n      await Promise.race([context.suspend().catch(() => {}), new Promise(done => setTimeout(done, 1000))])\n      if (!this.video.paused) this.resume().catch(() => {})\n    }, 5000)\n    await context.resume()\n  }\n\n'}
open(f, 'w').write(s[:start] + ways[sys.argv[1]] + s[end:])

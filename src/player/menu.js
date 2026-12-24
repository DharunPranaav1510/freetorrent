// The player's part of the menu bar. Each item only tells the window what was
// chosen. Plain letters and the space bar aren't here, because the window takes
// care of those itself.

const COMMAND = 'CmdOrCtrl'

/** `send(name, value)` passes a choice on. Ids start with "player-" so the
 *  items can be greyed out while another window is in front, all but Open Media. */
export function playerMenu (send) {
  const line = { type: 'separator' }
  const item = (label, name, { key, value, ...more } = {}) => ({
    id: `player-${name}${value === undefined ? '' : `-${value}`}`,
    label,
    enabled: false,
    ...(key ? { accelerator: key } : {}),
    ...more,
    click: () => send(name, value)
  })
  const several = (label, items) => ({ label, submenu: items })
  return [
    several('Playback', [
      item('Play or Pause', 'play'),
      item('Stop', 'stop', { key: `${COMMAND}+.` }),
      item('Previous', 'previous'),
      item('Next', 'next'),
      line,
      several('Jump', [
        item('Forward 3 Seconds', 'forward3'),
        item('Back 3 Seconds', 'back3'),
        item('Forward 10 Seconds', 'forward10'),
        item('Back 10 Seconds', 'back10'),
        item('Forward 1 Minute', 'forward60'),
        item('Back 1 Minute', 'back60'),
        item('Forward 5 Minutes', 'forward300'),
        item('Back 5 Minutes', 'back300')
      ]),
      item('Go to Time…', 'goto', { key: `${COMMAND}+J` }),
      item('Next Picture', 'frame'),
      item('Previous Picture', 'frameBack'),
      line,
      item('Faster', 'faster', { key: `${COMMAND}+Plus` }),
      item('Slower', 'slower', { key: `${COMMAND}+-` }),
      item('Normal Speed', 'normalSpeed'),
      line,
      item('Next Chapter', 'nextChapter'),
      item('Previous Chapter', 'previousChapter'),
      item('Add Bookmark', 'bookmark', { key: `${COMMAND}+B` }),
      line,
      item('Repeat a Part (A–B)', 'loopAB'),
      item('Repeat', 'loop'),
      item('Shuffle', 'shuffle'),
      item('Record', 'record', { key: `Shift+${COMMAND}+R` }),
      line,
      item('Open Media…', 'open', { key: `Shift+${COMMAND}+O`, enabled: true }), // Also without a player.,
      item('Playlist', 'playlist', { key: `Shift+${COMMAND}+P` }),
      item('Media Information', 'info', { key: `${COMMAND}+I` }),
      item('Close at the End', 'quitAtEnd')
    ]),
    several('Audio', [
      item('Louder', 'volumeUp'),
      item('Quieter', 'volumeDown'),
      item('Mute', 'mute'),
      line,
      item('Next Audio Track', 'audioTrack'),
      item('Next Speakers', 'nextOutput'),
      item('Sound Later', 'audioDelayUp'),
      item('Sound Earlier', 'audioDelayDown'),
      line,
      item('Audio Effects…', 'effectsAudio', { key: `Shift+${COMMAND}+A` }),
      item('Next Visualisation', 'visual')
    ]),
    several('Video', [
      item('Full Screen', 'fullscreen', { key: `Ctrl+${COMMAND}+F`, type: 'checkbox' }),
      item('Keep on Top', 'onTop', { type: 'checkbox' }),
      item('Mini Window', 'miniWindow'),
      line,
      item('Half Size', 'halfSize', { key: `${COMMAND}+0` }),
      item('Actual Size', 'normalSize', { key: `${COMMAND}+1` }),
      item('Double Size', 'doubleSize', { key: `${COMMAND}+2` }),
      item('Fit to Screen', 'fitScreen', { key: `${COMMAND}+3` }),
      line,
      item('Next Aspect Ratio', 'aspect'),
      item('Next Crop', 'crop'),
      item('Zoom In', 'zoomIn'),
      item('Zoom Out', 'zoomOut'),
      item('Rotate', 'rotate'),
      item('Deinterlace', 'deinterlace'),
      line,
      item('Take a Snapshot', 'snapshot', { key: `Alt+${COMMAND}+S` }),
      item('Video Effects…', 'effectsVideo', { key: `Shift+${COMMAND}+E` })
    ]),
    several('Subtitles', [
      item('Add Subtitle File…', 'addSubtitles'),
      item('Next Subtitle Track', 'subtitleTrack'),
      item('Subtitles Off', 'subtitleTracksOff'),
      line,
      item('Subtitles Later', 'subtitleDelayUp'),
      item('Subtitles Earlier', 'subtitleDelayDown'),
      item('Bigger', 'subtitleBigger'),
      item('Smaller', 'subtitleSmaller'),
      line,
      item('Track Synchronisation…', 'effectsSync')
    ])
  ]
}

#!/usr/bin/env node
// Makes the videos that check.mjs shrinks, with ffmpeg and, for the one like an iPhone's, this Mac's own encoder:
//   node check/videos.mjs <folder> [name]...
// Along the top, ten squares say the number of the picture, black for 0 and white for 1. Each second begins with a
// white picture and a beep.
import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const [folder, ...only] = process.argv.slice(2)
mkdirSync(folder, {recursive: true})

const PLACE = '+10.1234+020.5678/'
const BEEP = 'aevalsrc=0.6*sin(2*PI*1000*t)*lt(mod(t\\,1)\\,0.05):s=48000'

const picture = ({size, fps, seconds, noise = 12, before = ''}) => [
  `testsrc2=s=${size}:r=${fps}:d=${seconds}`,
  `noise=alls=${noise}:allf=t`, // or there would be next to nothing to encode
  `drawbox=c=white:t=fill:enable='lt(mod(t+0.0001,1),${1 / fps})'`,
  'drawbox=h=ih/8:c=black:t=fill',
  ...Array.from({length: 10}, (_, bit) => `drawbox=x=${bit}*iw/10:w=iw/10:h=ih/8:c=white:t=fill:enable='gte(mod(n,${2 ** (bit + 1)}),${2 ** bit})'`),
  before || 'null',
].join(',')

const HEVC = ['-c:v', 'hevc_videotoolbox', '-tag:v', 'hvc1']
const AVC = ['-c:v', 'h264_videotoolbox', '-profile:v', 'high']
const AAC = ['-c:a', 'aac_at', '-b:a', '128k', '-ac', '2']

const make = {
  /** Upside down, 60 pictures a second, without HDR, as an iPhone writes it with HDR turned off. */
  'hevc-60-turned.mov': {video: {size: '3840x2160', fps: 60, seconds: 8}, out: [...HEVC, '-b:v', '55M', ...AAC], turn: 180},
  /** Slow motion before anything makes it slow: it's all there at 240 a second. */
  'slow-motion.mov': {video: {size: '1920x1080', fps: 240, seconds: 4}, out: [...HEVC, '-b:v', '60M', ...AAC]},
  /** Android in poor light: pictures are missing here and there. The place is in the box Android uses. */
  'variable-android.mp4': {video: {size: '1920x1080', fps: 30, seconds: 12, before: "select='gt(mod(n,7),0)*gt(mod(n,11),1)+eq(mod(n,30),0)'"}, out: [...AVC, '-b:v', '17M', '-fps_mode', 'vfr', ...AAC, '-metadata', `location=${PLACE}`, '-metadata', `location-eng=${PLACE}`], turn: 90},
  /** As Samsung writes HDR. */
  'hdr10.mp4': {video: {size: '1920x1080', fps: 30, seconds: 6, before: 'format=p010le,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc'}, out: [...HEVC, '-profile:v', 'main10', '-b:v', '25M', '-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc', ...AAC]},
  'no-sound.mp4': {video: {size: '1920x1080', fps: 30, seconds: 6}, out: [...AVC, '-b:v', '17M', '-an'], silent: true},
  /** Sound that isn't compressed, as cameras write it. It has to be encoded, not only copied. */
  'plain-sound.mov': {video: {size: '1920x1080', fps: 30, seconds: 10}, out: [...AVC, '-b:v', '17M', '-c:a', 'pcm_s16le', '-ac', '2']},
  /** The sound begins half a second after the pictures, and so do its beeps. */
  'late-sound.mp4': {video: {size: '1280x720', fps: 30, seconds: 8}, out: [...AVC, '-b:v', '8M', ...AAC], late: 0.5},
  'ten-minutes.mp4': {video: {size: '1920x1080', fps: 30, seconds: 60}, out: [...AVC, '-b:v', '12M', ...AAC], times: 10},
}

const wanted = name => !only.length || only.includes(name)
for (const [name, {video, out, turn, silent, late, times}] of Object.entries(make)) {
  const file = join(folder, name)
  if (!wanted(name) || existsSync(file)) continue
  const run = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], {stdio: 'inherit'})
  const flat = turn || times || late ? join(folder, `flat-${name}`) : file
  run('-f', 'lavfi', '-i', picture(video),
    ...silent ? [] : ['-f', 'lavfi', '-i', BEEP],
    '-pix_fmt', name === 'hdr10.mp4' ? 'p010le' : 'yuv420p', ...out, '-t', String(video.seconds), flat)
  if (flat !== file) {
    run(...turn ? ['-display_rotation', String(turn)] : times ? ['-stream_loop', String(times - 1)] : [], '-i', flat,
      ...late ? ['-itsoffset', String(late), '-i', flat, '-map', '0:v', '-map', '1:a'] : [], '-c', 'copy', '-map_metadata', '0', file)
    execFileSync('rm', [flat])
  }
  console.log(name)
}

const iphone = join(folder, 'iphone-hdr.mov')
if (wanted('iphone-hdr.mov') && !existsSync(iphone)) {
  execFileSync('swift', ['-suppress-warnings', fileURLToPath(new URL('iphone.swift', import.meta.url)), iphone, '12'], {stdio: 'inherit'})
  console.log('iphone-hdr.mov')
}

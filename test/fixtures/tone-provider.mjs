// 测试用的最小音源提供者：只认 describe 与 render，render 写一段 440 Hz 正弦。
// 它照着 docs/source-protocol.md v1 写，用来测调用方那一侧有没有说错话。
import { writeFileSync } from 'node:fs'

let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let index = buffer.indexOf('\n')
  while (index >= 0) {
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    index = buffer.indexOf('\n')
    if (!line) continue
    const request = JSON.parse(line)
    if (request.op === 'describe') {
      process.stdout.write(`${JSON.stringify({
        type: 'result',
        id: request.id,
        ok: true,
        provider: { name: 'tone', version: '0' },
        sources: [{
          id: 'tone.sine',
          name: 'Sine',
          kinds: ['instrument'],
          presets: [{ id: 'a440', name: 'A 440' }],
          notes: 'always 440 Hz',
        }],
      })}\n`)
    } else if (request.op === 'render') {
      const sampleRate = 48000
      const frames = Math.round(request.durationSec * sampleRate)
      const data = Buffer.alloc(frames * 2)
      for (let i = 0; i < frames; i++) {
        const value = Math.round(Math.sin(2 * Math.PI * 440 * i / sampleRate) * 0.25 * 32767)
        data.writeInt16LE(value, i * 2)
      }
      const header = Buffer.alloc(44)
      header.write('RIFF', 0)
      header.writeUInt32LE(36 + data.length, 4)
      header.write('WAVE', 8)
      header.write('fmt ', 12)
      header.writeUInt32LE(16, 16)
      header.writeUInt16LE(1, 20)
      header.writeUInt16LE(1, 22)
      header.writeUInt32LE(sampleRate, 24)
      header.writeUInt32LE(sampleRate * 2, 28)
      header.writeUInt16LE(2, 32)
      header.writeUInt16LE(16, 34)
      header.write('data', 36)
      header.writeUInt32LE(data.length, 40)
      writeFileSync(request.out, Buffer.concat([header, data]))
      process.stdout.write(`${JSON.stringify({
        type: 'result',
        id: request.id,
        ok: true,
        audio: request.out,
        seconds: request.durationSec,
      })}\n`)
    } else if (request.op === 'shutdown') {
      process.exit(0)
    }
  }
})

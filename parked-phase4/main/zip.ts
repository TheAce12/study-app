/**
 * Minimal ZIP writer/reader (deflate via zlib) for the app's own backups: no dependency needed.
 * Writes standard zip files any tool can open; reads the zips it wrote (deflate or stored, no zip64).
 */
import { createWriteStream, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { deflateRawSync, inflateRawSync } from 'node:zlib'

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function dosTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  }
}

/** Writes `entries` (zip path -> file on disk) to `out`. Files are read one at a time (fine up to a few hundred MB each). */
export async function writeZip(out: string, entries: { name: string; path: string }[]): Promise<number> {
  mkdirSync(dirname(out), { recursive: true })
  const stream = createWriteStream(out)
  const write = (b: Buffer): Promise<void> => new Promise((res, rej) => stream.write(b, (e) => (e ? rej(e) : res())))
  const central: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const data = readFileSync(e.path)
    const crc = crc32(data)
    const packed = deflateRawSync(data, { level: 6 })
    const useDeflate = packed.length < data.length
    const body = useDeflate ? packed : data
    const name = Buffer.from(e.name.split(sep).join('/'), 'utf8')
    const { time, date } = dosTime(statSync(e.path).mtime)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6) // UTF-8 names
    local.writeUInt16LE(useDeflate ? 8 : 0, 8)
    local.writeUInt16LE(time, 10)
    local.writeUInt16LE(date, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    await write(local)
    await write(name)
    await write(body)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0)
    c.writeUInt16LE(20, 4)
    c.writeUInt16LE(20, 6)
    c.writeUInt16LE(0x0800, 8)
    c.writeUInt16LE(useDeflate ? 8 : 0, 10)
    c.writeUInt16LE(time, 12)
    c.writeUInt16LE(date, 14)
    c.writeUInt32LE(crc, 16)
    c.writeUInt32LE(body.length, 20)
    c.writeUInt32LE(data.length, 24)
    c.writeUInt16LE(name.length, 28)
    c.writeUInt32LE(offset, 42)
    central.push(c, name)
    offset += 30 + name.length + body.length
    if (offset > 0xfffffff0) throw new Error('Backup too large for a zip without zip64')
  }
  const cd = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(offset, 16)
  await write(cd)
  await write(end)
  await new Promise<void>((res) => stream.end(res))
  return offset + cd.length + 22
}

/** Lists the entries of a zip (name -> {method, size, offset, compressed}). */
export function readZipIndex(path: string): { name: string; method: number; compressed: number; size: number; offset: number; crc: number }[] {
  const buf = readFileSync(path)
  let eocd = buf.length - 22
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--
  if (eocd < 0) throw new Error('Not a zip file')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const out = []
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Damaged zip')
    const method = buf.readUInt16LE(p + 10)
    const crc = buf.readUInt32LE(p + 16)
    const compressed = buf.readUInt32LE(p + 20)
    const size = buf.readUInt32LE(p + 24)
    const nameLen = buf.readUInt16LE(p + 28)
    const extra = buf.readUInt16LE(p + 30)
    const comment = buf.readUInt16LE(p + 32)
    const offset = buf.readUInt32LE(p + 42)
    out.push({ name: buf.toString('utf8', p + 46, p + 46 + nameLen), method, compressed, size, offset, crc })
    p += 46 + nameLen + extra + comment
  }
  return out
}

/** Extracts every entry of `zip` under `dir` (paths are checked to stay inside it). Verifies CRCs. */
export function extractZip(zip: string, dir: string, only?: (name: string) => boolean): number {
  const buf = readFileSync(zip)
  let n = 0
  for (const e of readZipIndex(zip)) {
    if (only && !only(e.name)) continue
    const target = join(dir, ...e.name.split('/'))
    if (!target.startsWith(join(dir) + sep)) throw new Error(`Unsafe path in backup: ${e.name}`)
    const nameLen = buf.readUInt16LE(e.offset + 26)
    const extra = buf.readUInt16LE(e.offset + 28)
    const start = e.offset + 30 + nameLen + extra
    const raw = buf.subarray(start, start + e.compressed)
    const data = e.method === 8 ? inflateRawSync(raw) : Buffer.from(raw)
    if (crc32(data) !== e.crc) throw new Error(`Backup is damaged (${e.name})`)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, data)
    n++
  }
  return n
}


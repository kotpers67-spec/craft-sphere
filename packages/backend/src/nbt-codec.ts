import zlib from 'node:zlib';

export const enum NbtTagType {
  End = 0,
  Byte = 1,
  Short = 2,
  Int = 3,
  Long = 4,
  Float = 5,
  Double = 6,
  ByteArray = 7,
  String = 8,
  List = 9,
  Compound = 10,
  IntArray = 11,
  LongArray = 12,
}

export type NbtValue =
  | { type: NbtTagType.Byte; value: number }
  | { type: NbtTagType.Short; value: number }
  | { type: NbtTagType.Int; value: number }
  | { type: NbtTagType.Long; value: bigint }
  | { type: NbtTagType.Float; value: number }
  | { type: NbtTagType.Double; value: number }
  | { type: NbtTagType.ByteArray; value: Buffer }
  | { type: NbtTagType.String; value: string }
  | { type: NbtTagType.List; itemType: NbtTagType; value: NbtValue[] }
  | { type: NbtTagType.Compound; value: Record<string, NbtValue> }
  | { type: NbtTagType.IntArray; value: number[] }
  | { type: NbtTagType.LongArray; value: bigint[] };

export interface NbtRoot {
  name: string;
  root: Record<string, NbtValue>;
}

class NbtReader {
  private offset = 0;
  constructor(private readonly buf: Buffer) {}

  readUInt8(): number {
    const v = this.buf.readUInt8(this.offset);
    this.offset += 1;
    return v;
  }

  readInt8(): number {
    const v = this.buf.readInt8(this.offset);
    this.offset += 1;
    return v;
  }

  readInt16(): number {
    const v = this.buf.readInt16BE(this.offset);
    this.offset += 2;
    return v;
  }

  readUInt16(): number {
    const v = this.buf.readUInt16BE(this.offset);
    this.offset += 2;
    return v;
  }

  readInt32(): number {
    const v = this.buf.readInt32BE(this.offset);
    this.offset += 4;
    return v;
  }

  readInt64(): bigint {
    const v = this.buf.readBigInt64BE(this.offset);
    this.offset += 8;
    return v;
  }

  readFloat(): number {
    const v = this.buf.readFloatBE(this.offset);
    this.offset += 4;
    return v;
  }

  readDouble(): number {
    const v = this.buf.readDoubleBE(this.offset);
    this.offset += 8;
    return v;
  }

  readString(): string {
    const len = this.readUInt16();
    if (this.offset + len > this.buf.length) {
      throw new Error(`Invalid NBT String length: ${len}`);
    }
    const s = this.buf.toString('utf8', this.offset, this.offset + len);
    this.offset += len;
    return s;
  }

  readPayload(type: NbtTagType): NbtValue {
    switch (type) {
      case NbtTagType.Byte:
        return { type, value: this.readInt8() };
      case NbtTagType.Short:
        return { type, value: this.readInt16() };
      case NbtTagType.Int:
        return { type, value: this.readInt32() };
      case NbtTagType.Long:
        return { type, value: this.readInt64() };
      case NbtTagType.Float:
        return { type, value: this.readFloat() };
      case NbtTagType.Double:
        return { type, value: this.readDouble() };
      case NbtTagType.ByteArray: {
        const len = this.readInt32();
        if (len < 0 || this.offset + len > this.buf.length) {
          throw new Error(`Invalid NBT ByteArray length: ${len}`);
        }
        const slice = Buffer.from(this.buf.subarray(this.offset, this.offset + len));
        this.offset += len;
        return { type, value: slice };
      }
      case NbtTagType.String:
        return { type, value: this.readString() };
      case NbtTagType.List: {
        const itemType = this.readUInt8() as NbtTagType;
        const len = this.readInt32();
        if (len < 0 || len > 100_000) {
          throw new Error(`Invalid NBT List length: ${len}`);
        }
        if (itemType === NbtTagType.End && len > 0) {
          const savedOffset = this.offset;
          try {
            const recovered: NbtValue[] = [];
            for (let i = 0; i < len; i++) {
              if (this.offset >= this.buf.length) {
                throw new Error('Unexpected EOF during TAG_List(End) recovery');
              }
              const peekTag = this.buf.readUInt8(this.offset);
              if (peekTag > NbtTagType.LongArray) {
                throw new Error(`Invalid tag byte ${peekTag} during TAG_List(End) recovery`);
              }
              recovered.push(this.readPayload(NbtTagType.Compound));
            }
            return { type, itemType: NbtTagType.Compound, value: recovered };
          } catch {
            this.offset = savedOffset;
            return { type, itemType: NbtTagType.End, value: [] };
          }
        }
        const items: NbtValue[] = [];
        for (let i = 0; i < len; i++) {
          items.push(this.readPayload(itemType));
        }
        return { type, itemType, value: items };
      }
      case NbtTagType.Compound: {
        const map: Record<string, NbtValue> = {};
        while (this.offset < this.buf.length) {
          const tagType = this.readUInt8() as NbtTagType;
          if (tagType === NbtTagType.End) break;
          const name = this.readString();
          map[name] = this.readPayload(tagType);
        }
        return { type, value: map };
      }
      case NbtTagType.IntArray: {
        const len = this.readInt32();
        if (len < 0 || this.offset + len * 4 > this.buf.length) {
          throw new Error(`Invalid NBT IntArray length: ${len}`);
        }
        const arr: number[] = [];
        for (let i = 0; i < len; i++) arr.push(this.readInt32());
        return { type, value: arr };
      }
      case NbtTagType.LongArray: {
        const len = this.readInt32();
        if (len < 0 || this.offset + len * 8 > this.buf.length) {
          throw new Error(`Invalid NBT LongArray length: ${len}`);
        }
        const arr: bigint[] = [];
        for (let i = 0; i < len; i++) arr.push(this.readInt64());
        return { type, value: arr };
      }
      default:
        throw new Error(`Unsupported NBT tag type: ${type}`);
    }
  }
}

class NbtWriter {
  private chunks: Buffer[] = [];

  writeUInt8(v: number) {
    const b = Buffer.allocUnsafe(1);
    b.writeUInt8(v & 0xff, 0);
    this.chunks.push(b);
  }

  writeInt8(v: number) {
    const b = Buffer.allocUnsafe(1);
    b.writeInt8(v, 0);
    this.chunks.push(b);
  }

  writeInt16(v: number) {
    const b = Buffer.allocUnsafe(2);
    b.writeInt16BE(v, 0);
    this.chunks.push(b);
  }

  writeUInt16(v: number) {
    const b = Buffer.allocUnsafe(2);
    b.writeUInt16BE(v, 0);
    this.chunks.push(b);
  }

  writeInt32(v: number) {
    const b = Buffer.allocUnsafe(4);
    b.writeInt32BE(v, 0);
    this.chunks.push(b);
  }

  writeInt64(v: bigint) {
    const b = Buffer.allocUnsafe(8);
    b.writeBigInt64BE(v, 0);
    this.chunks.push(b);
  }

  writeFloat(v: number) {
    const b = Buffer.allocUnsafe(4);
    b.writeFloatBE(v, 0);
    this.chunks.push(b);
  }

  writeDouble(v: number) {
    const b = Buffer.allocUnsafe(8);
    b.writeDoubleBE(v, 0);
    this.chunks.push(b);
  }

  writeString(s: string) {
    const strBuf = Buffer.from(s, 'utf8');
    if (strBuf.length > 65535) {
      throw new Error(`NBT string exceeds uint16 limit (${strBuf.length} bytes)`);
    }
    this.writeUInt16(strBuf.length);
    this.chunks.push(strBuf);
  }

  writePayload(node: NbtValue) {
    switch (node.type) {
      case NbtTagType.Byte:
        this.writeInt8(node.value);
        break;
      case NbtTagType.Short:
        this.writeInt16(node.value);
        break;
      case NbtTagType.Int:
        this.writeInt32(node.value);
        break;
      case NbtTagType.Long:
        this.writeInt64(node.value);
        break;
      case NbtTagType.Float:
        this.writeFloat(node.value);
        break;
      case NbtTagType.Double:
        this.writeDouble(node.value);
        break;
      case NbtTagType.ByteArray:
        this.writeInt32(node.value.length);
        this.chunks.push(node.value);
        break;
      case NbtTagType.String:
        this.writeString(node.value);
        break;
      case NbtTagType.List: {
        const effectiveItemType =
          node.value.length > 0 && node.itemType === NbtTagType.End
            ? node.value[0].type
            : node.itemType;
        this.writeUInt8(effectiveItemType);
        this.writeInt32(node.value.length);
        for (const item of node.value) this.writePayload(item);
        break;
      }
      case NbtTagType.Compound:
        for (const [k, v] of Object.entries(node.value)) {
          this.writeUInt8(v.type);
          this.writeString(k);
          this.writePayload(v);
        }
        this.writeUInt8(NbtTagType.End);
        break;
      case NbtTagType.IntArray:
        this.writeInt32(node.value.length);
        for (const n of node.value) this.writeInt32(n);
        break;
      case NbtTagType.LongArray:
        this.writeInt32(node.value.length);
        for (const n of node.value) this.writeInt64(n);
        break;
    }
  }

  toBuffer(): Buffer {
    return Buffer.concat(this.chunks);
  }
}

const MAX_NBT_GUNZIP_BYTES = 64 * 1024 * 1024;

export function parseNbtFile(rawOrGzipped: Buffer): NbtRoot {
  const isGzip = rawOrGzipped.length >= 2 && rawOrGzipped[0] === 0x1f && rawOrGzipped[1] === 0x8b;
  const buf = isGzip
    ? zlib.gunzipSync(rawOrGzipped, { maxOutputLength: MAX_NBT_GUNZIP_BYTES })
    : rawOrGzipped;
  const reader = new NbtReader(buf);
  const rootType = reader.readUInt8() as NbtTagType;
  if (rootType !== NbtTagType.Compound) {
    throw new Error(`Expected root Compound tag, got ${rootType}`);
  }
  const name = reader.readString();
  const payload = reader.readPayload(NbtTagType.Compound);
  if (payload.type !== NbtTagType.Compound) {
    throw new Error('Invalid root NBT payload');
  }
  return { name, root: payload.value };
}

export function serializeNbtFile(nbt: NbtRoot, gzip = true): Buffer {
  const writer = new NbtWriter();
  writer.writeUInt8(NbtTagType.Compound);
  writer.writeString(nbt.name);
  writer.writePayload({ type: NbtTagType.Compound, value: nbt.root });
  const raw = writer.toBuffer();
  return gzip ? zlib.gzipSync(raw) : raw;
}

export async function parseNbtFileAsync(rawOrGzipped: Buffer): Promise<NbtRoot> {
  const isGzip = rawOrGzipped.length >= 2 && rawOrGzipped[0] === 0x1f && rawOrGzipped[1] === 0x8b;
  const buf = isGzip
    ? await new Promise<Buffer>((resolve, reject) => {
        zlib.gunzip(rawOrGzipped, { maxOutputLength: MAX_NBT_GUNZIP_BYTES }, (err, out) => {
          if (err) reject(err);
          else resolve(out);
        });
      })
    : rawOrGzipped;
  const reader = new NbtReader(buf);
  const rootType = reader.readUInt8() as NbtTagType;
  if (rootType !== NbtTagType.Compound) {
    throw new Error(`Expected root Compound tag, got ${rootType}`);
  }
  const name = reader.readString();
  const payload = reader.readPayload(NbtTagType.Compound);
  if (payload.type !== NbtTagType.Compound) {
    throw new Error('Invalid root NBT payload');
  }
  return { name, root: payload.value };
}

export async function serializeNbtFileAsync(nbt: NbtRoot, gzip = true): Promise<Buffer> {
  const writer = new NbtWriter();
  writer.writeUInt8(NbtTagType.Compound);
  writer.writeString(nbt.name);
  writer.writePayload({ type: NbtTagType.Compound, value: nbt.root });
  const raw = writer.toBuffer();
  if (!gzip) return raw;
  return await new Promise<Buffer>((resolve, reject) => {
    zlib.gzip(raw, (err, out) => {
      if (err) reject(err);
      else resolve(out);
    });
  });
}

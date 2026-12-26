import fs from 'node:fs';
import zlib from 'node:zlib';
import jpegMod from './jpeg-codec.mjs';

const jpeg = jpegMod?.decode ? jpegMod : jpegMod?.default || jpegMod;

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function unfilterScanline(filterType, src, srcOff, out, outOff, rowBytes, bpp) {
  for (let x = 0; x < rowBytes; x += 1) {
    const raw = src[srcOff + x];
    const a = x >= bpp ? out[outOff + x - bpp] : 0;
    const b = outOff >= rowBytes ? out[outOff - rowBytes + x] : 0;
    const c = x >= bpp && outOff >= rowBytes ? out[outOff - rowBytes + x - bpp] : 0;
    let val;
    if (filterType === 0) val = raw;
    else if (filterType === 1) val = (raw + a) & 0xff;
    else if (filterType === 2) val = (raw + b) & 0xff;
    else if (filterType === 3) val = (raw + ((a + b) >>> 1)) & 0xff;
    else if (filterType === 4) val = (raw + paethPredictor(a, b, c)) & 0xff;
    else throw new Error(`不支持的 PNG 滤镜类型: ${filterType}`);
    out[outOff + x] = val;
  }
}

function decodePassToRgba(
  raw,
  rawOffset,
  passW,
  passH,
  bitDepth,
  colorType,
  palette,
  trns,
  rgba,
  fullW,
  startX,
  startY,
  stepX,
  stepY
) {
  const channels =
    colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : 4;
  const bitsPerPixel = channels * bitDepth;
  const rowBytes = Math.ceil((passW * bitsPerPixel) / 8);
  const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8));
  const scanBuf = Buffer.alloc(rowBytes * passH);

  let pos = rawOffset;
  for (let y = 0; y < passH; y += 1) {
    const filterType = raw[pos++];
    unfilterScanline(filterType, raw, pos, scanBuf, y * rowBytes, rowBytes, bpp);
    pos += rowBytes;
  }

  for (let y = 0; y < passH; y += 1) {
    const rowOff = y * rowBytes;
    const dstY = startY + y * stepY;
    for (let x = 0; x < passW; x += 1) {
      const dstX = startX + x * stepX;
      const dstIdx = (dstY * fullW + dstX) * 4;

      if (colorType === 6) {
        if (bitDepth === 8) {
          const i = rowOff + x * 4;
          rgba[dstIdx] = scanBuf[i];
          rgba[dstIdx + 1] = scanBuf[i + 1];
          rgba[dstIdx + 2] = scanBuf[i + 2];
          rgba[dstIdx + 3] = scanBuf[i + 3];
        } else {
          const i = rowOff + x * 8;
          rgba[dstIdx] = scanBuf[i];
          rgba[dstIdx + 1] = scanBuf[i + 2];
          rgba[dstIdx + 2] = scanBuf[i + 4];
          rgba[dstIdx + 3] = scanBuf[i + 6];
        }
      } else if (colorType === 2) {
        if (bitDepth === 8) {
          const i = rowOff + x * 3;
          const r = scanBuf[i];
          const g = scanBuf[i + 1];
          const b = scanBuf[i + 2];
          rgba[dstIdx] = r;
          rgba[dstIdx + 1] = g;
          rgba[dstIdx + 2] = b;
          rgba[dstIdx + 3] =
            trns &&
            trns.length >= 6 &&
            r === trns.readUInt16BE(0) &&
            g === trns.readUInt16BE(2) &&
            b === trns.readUInt16BE(4)
              ? 0
              : 255;
        } else {
          const i = rowOff + x * 6;
          rgba[dstIdx] = scanBuf[i];
          rgba[dstIdx + 1] = scanBuf[i + 2];
          rgba[dstIdx + 2] = scanBuf[i + 4];
          rgba[dstIdx + 3] = 255;
        }
      } else if (colorType === 0) {
        let gVal;
        if (bitDepth === 8) gVal = scanBuf[rowOff + x];
        else if (bitDepth === 16) gVal = scanBuf[rowOff + x * 2];
        else {
          const perByte = 8 / bitDepth;
          const byte = scanBuf[rowOff + Math.floor(x / perByte)];
          const shift = 8 - bitDepth * ((x % perByte) + 1);
          const mask = (1 << bitDepth) - 1;
          gVal = Math.round((((byte >>> shift) & mask) / mask) * 255);
        }
        rgba[dstIdx] = gVal;
        rgba[dstIdx + 1] = gVal;
        rgba[dstIdx + 2] = gVal;
        rgba[dstIdx + 3] = trns && trns.length >= 2 && gVal === trns.readUInt16BE(0) ? 0 : 255;
      } else if (colorType === 4) {
        if (bitDepth === 8) {
          const i = rowOff + x * 2;
          rgba[dstIdx] = scanBuf[i];
          rgba[dstIdx + 1] = scanBuf[i];
          rgba[dstIdx + 2] = scanBuf[i];
          rgba[dstIdx + 3] = scanBuf[i + 1];
        } else {
          const i = rowOff + x * 4;
          rgba[dstIdx] = scanBuf[i];
          rgba[dstIdx + 1] = scanBuf[i];
          rgba[dstIdx + 2] = scanBuf[i];
          rgba[dstIdx + 3] = scanBuf[i + 2];
        }
      } else if (colorType === 3) {
        let pIdx;
        if (bitDepth === 8) {
          pIdx = scanBuf[rowOff + x];
        } else {
          const perByte = 8 / bitDepth;
          const byte = scanBuf[rowOff + Math.floor(x / perByte)];
          const shift = 8 - bitDepth * ((x % perByte) + 1);
          const mask = (1 << bitDepth) - 1;
          pIdx = (byte >>> shift) & mask;
        }
        const off = pIdx * 3;
        rgba[dstIdx] = palette ? palette[off] || 0 : 0;
        rgba[dstIdx + 1] = palette ? palette[off + 1] || 0 : 0;
        rgba[dstIdx + 2] = palette ? palette[off + 2] || 0 : 0;
        rgba[dstIdx + 3] = trns && pIdx < trns.length ? trns[pIdx] : 255;
      }
    }
  }
  return pos;
}

export function decodePng(buffer) {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('无效的 PNG 文件头');
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  let interlace = 0;
  let palette = null;
  let trns = null;
  const idatChunks = [];

  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) break;

    if (type === 'IHDR') {
      width = buffer.readUInt32BE(dataStart);
      height = buffer.readUInt32BE(dataStart + 4);
      bitDepth = buffer[dataStart + 8];
      colorType = buffer[dataStart + 9];
      interlace = buffer[dataStart + 12];
    } else if (type === 'PLTE') {
      palette = buffer.subarray(dataStart, dataEnd);
    } else if (type === 'tRNS') {
      trns = buffer.subarray(dataStart, dataEnd);
    } else if (type === 'IDAT') {
      idatChunks.push(buffer.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (!width || !height || idatChunks.length === 0) {
    throw new Error('PNG 数据不完整');
  }
  if (![0, 2, 3, 4, 6].includes(colorType)) {
    throw new Error(`不支持的 PNG 色彩类型: ${colorType}`);
  }
  if (![1, 2, 4, 8, 16].includes(bitDepth)) {
    throw new Error(`不支持的 PNG 位深: ${bitDepth}`);
  }

  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const rgba = new Uint8Array(width * height * 4);

  if (interlace === 0) {
    decodePassToRgba(raw, 0, width, height, bitDepth, colorType, palette, trns, rgba, width, 0, 0, 1, 1);
  } else if (interlace === 1) {
    // Adam7 7-pass interlace
    const passes = [
      [0, 0, 8, 8],
      [4, 0, 8, 8],
      [0, 4, 4, 8],
      [2, 0, 4, 4],
      [0, 2, 2, 4],
      [1, 0, 2, 2],
      [0, 1, 1, 2],
    ];
    let pos = 0;
    for (const [sx, sy, dx, dy] of passes) {
      const pw = Math.ceil((width - sx) / dx);
      const ph = Math.ceil((height - sy) / dy);
      if (pw <= 0 || ph <= 0) continue;
      pos = decodePassToRgba(raw, pos, pw, ph, bitDepth, colorType, palette, trns, rgba, width, sx, sy, dx, dy);
    }
  } else {
    throw new Error(`不支持的 PNG 交错模式: ${interlace}`);
  }

  return { width, height, data: rgba, format: 'png' };
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

export function encodePng(rgba, width, height) {
  // Check if image is completely opaque so we can save 25% space with RGB colorType 2
  let hasAlpha = false;
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] < 255) {
      hasAlpha = true;
      break;
    }
  }
  const channels = hasAlpha ? 4 : 3;
  const colorType = hasAlpha ? 6 : 2;
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);

  // Use Sub filter (1) for significantly better deflate compression on photographic images
  for (let y = 0; y < height; y += 1) {
    const outRow = y * (stride + 1);
    raw[outRow] = 1; // filter type Sub
    for (let x = 0; x < width; x += 1) {
      const srcIdx = (y * width + x) * 4;
      const dstIdx = outRow + 1 + x * channels;
      const prevSrc = x > 0 ? srcIdx - 4 : -1;
      raw[dstIdx] = (rgba[srcIdx] - (prevSrc >= 0 ? rgba[prevSrc] : 0)) & 0xff;
      raw[dstIdx + 1] = (rgba[srcIdx + 1] - (prevSrc >= 0 ? rgba[prevSrc + 1] : 0)) & 0xff;
      raw[dstIdx + 2] = (rgba[srcIdx + 2] - (prevSrc >= 0 ? rgba[prevSrc + 2] : 0)) & 0xff;
      if (hasAlpha) {
        raw[dstIdx + 3] = (rgba[srcIdx + 3] - (prevSrc >= 0 ? rgba[prevSrc + 3] : 0)) & 0xff;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    PNG_SIG,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function decodeImageBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    throw new Error('图像文件内容为空或已损坏');
  }
  // PNG
  if (buffer.subarray(0, 8).equals(PNG_SIG)) {
    return decodePng(buffer);
  }
  // JPEG (FF D8)
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    const decoded = jpeg.decode(buffer, {
      useTArray: true,
      formatAsRGBA: true,
      maxMemoryUsageInMB: 512,
      maxResolutionInMP: 64,
    });
    return {
      width: decoded.width,
      height: decoded.height,
      data: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength),
      format: 'jpeg',
    };
  }
  // WebP detection
  if (
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    throw new Error('暂不支持直接像素修复 WebP 格式，请转为 PNG 或 JPG，或切换使用「GPT 去噪洗图（指令重绘）」');
  }
  throw new Error('不支持的图片格式（仅支持 PNG / JPG）');
}

export function decodeImageFile(filePath) {
  return decodeImageBuffer(fs.readFileSync(filePath));
}

export function encodeImageFile(filePath, { data, width, height, format = 'png' }, { jpegQuality = 94 } = {}) {
  if (format === 'jpeg' || format === 'jpg') {
    const encoded = jpeg.encode({ data: Buffer.from(data.buffer, data.byteOffset, data.byteLength), width, height }, jpegQuality);
    fs.writeFileSync(filePath, encoded.data);
    return;
  }
  fs.writeFileSync(filePath, encodePng(data, width, height));
}

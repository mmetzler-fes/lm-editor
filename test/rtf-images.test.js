import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rtfPictures, replaceLocalImages } from '../src/doc/rtf-images.js';

const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');

/** DIB 1×1 mit `bpp` Bit. */
function dib(bpp) {
  const colors = bpp <= 8 ? 1 << bpp : 0;
  const u = new Uint8Array(40 + colors * 4 + 4);
  const v = new DataView(u.buffer);
  v.setUint32(0, 40, true); v.setInt32(4, 1, true); v.setInt32(8, 1, true);
  v.setUint16(12, 1, true); v.setUint16(14, bpp, true);
  return u;
}

/** WMF mit zwei META_STRETCHDIB (Maske 8 Bit, Bild 24 Bit), wie LibreOffice es ablegt. */
function wmf() {
  const recs = [dib(8), dib(24)].map((d) => {
    const r = new Uint8Array(6 + 22 + d.length + (d.length % 2));
    const v = new DataView(r.buffer);
    v.setUint32(0, r.length / 2, true); v.setUint16(4, 0x0f43, true);
    r.set(d, 28);
    return r;
  });
  const head = new Uint8Array(18);
  new DataView(head.buffer).setUint16(2, 9, true);
  const end = new Uint8Array([3, 0, 0, 0, 0, 0]);
  const all = new Uint8Array(18 + recs[0].length + recs[1].length + 6);
  all.set(head, 0); all.set(recs[0], 18); all.set(recs[1], 18 + recs[0].length); all.set(end, all.length - 6);
  return all;
}

test('Bilder aus dem RTF in Reihenfolge, Ersatzbilder übersprungen', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const rtf = `{\\rtf1 {\\*\\shppict{\\pict{\\*\\blipuid abc}\\pngblip\\picw10 ${hex(png)}}}{\\*\\nonshppict{\\pict\\wmetafile8 0102}}`
    + ` text {\\pict\\picw10\\wmetafile8\n${hex(wmf())}}}`;
  const pics = rtfPictures(rtf);
  assert.equal(pics.length, 2);
  assert.equal(pics[0].type, 'image/png');
  assert.deepEqual([...pics[0].bytes], [...png]);
  assert.equal(pics[1].type, 'image/bmp');
  assert.equal(String.fromCharCode(pics[1].bytes[0], pics[1].bytes[1]), 'BM');
  assert.equal(new DataView(pics[1].bytes.buffer).getUint16(14 + 14, true), 24, 'Bild statt Maske');
});

test('file:-Bilder im HTML ersetzt, andere bleiben', async () => {
  const rtf = `{\\rtf1{\\pict\\pngblip 89504e47}{\\pict\\jpegblip ffd8}}`;
  const html = '<p><img src="file:///tmp/lu1/a.gif" width="382"><img src="https://x/y.png"><img src=\'file:///tmp/lu1/b.gif\'></p>';
  const out = await replaceLocalImages(html, rtf, async (p) => `/api/${p.type}`);
  assert.equal(out, '<p><img src="/api/image/png" width="382"><img src="https://x/y.png"><img src=\'/api/image/jpeg\'></p>');
});

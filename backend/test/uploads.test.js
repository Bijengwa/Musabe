// Upload checks (src/lib/uploads.js). No database needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const sharp = require('sharp');
const { checkFile } = require('../src/lib/uploads');

const refused = async (p, re) => {
  await assert.rejects(p, (e) => e.status === 400 && (!re || re.test(e.message)));
};

test('a real photo is kept, but code hidden after it and EXIF details are dropped', async () => {
  const photo = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#3a7' } })
    .jpeg().withMetadata({ exif: { IFD0: { Copyright: 'hidden-note' } } }).toBuffer();
  const f = await checkFile(Buffer.concat([photo, Buffer.from('<script>alert(1)</script>')]), ['jpg', 'png', 'pdf'], 3000000);
  assert.equal(f.mime, 'image/jpeg');
  assert.equal(f.data.includes(Buffer.from('<script>')), false);
  assert.equal(f.data.includes(Buffer.from('hidden-note')), false);
});

test('a PNG stays a PNG', async () => {
  const png = await sharp({ create: { width: 8, height: 8, channels: 4, background: '#0000' } }).png().toBuffer();
  assert.equal((await checkFile(png, ['jpg', 'png'], 400000)).mime, 'image/png');
});

test('a script with a photo header is refused', async () => {
  await refused(checkFile(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('<?php ?>')]), ['jpg', 'png'], 400000), /not a real picture/);
});

test('types not allowed here are refused', async () => {
  await refused(checkFile(Buffer.from('<html><script>x</script></html>'), ['jpg', 'png', 'pdf'], 3000000));
  await refused(checkFile(Buffer.from('MZ\x90\x00'), ['jpg', 'png', 'pdf'], 3000000));
});

test('a file over the limit is refused', async () => {
  await refused(checkFile(Buffer.alloc(500, 1), ['pdf'], 100), /too big/);
});

test('a plain PDF is accepted; PDFs with scripts or a password are refused', async () => {
  const ok = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF');
  assert.equal((await checkFile(ok, ['pdf'], 3000000)).mime, 'application/pdf');
  const packed = zlib.deflateSync(Buffer.from('<</S/Launch/F(cmd.exe)>>'));
  const bad = [
    Buffer.from('%PDF-1.4\n1 0 obj<</S/JavaScript/JS(app.alert(1))>>endobj'),
    Buffer.from('%PDF-1.4\n1 0 obj<</S/J#61vaScript>>endobj'),
    Buffer.concat([Buffer.from(`%PDF-1.5\n5 0 obj<</Type/ObjStm/N 1/First 4/Filter/FlateDecode/Length ${packed.length}>>stream\n`), packed, Buffer.from('\nendstream endobj')]),
  ];
  for (const pdf of bad) await refused(checkFile(pdf, ['pdf'], 3000000), /scripts/);
  await refused(checkFile(Buffer.from('%PDF-1.4\ntrailer<</Encrypt 9 0 R>>'), ['pdf'], 3000000), /Password/);
});

// One stream object: `dict` is the dictionary text, `data` the stream bytes.
const pdfStream = (num, dict, data) =>
  Buffer.concat([Buffer.from(`${num} 0 obj\n<<${dict}/Length ${data.length}>>\nstream\n`), data, Buffer.from('\nendstream\nendobj\n')]);
const pdf = (...parts) => Buffer.concat([Buffer.from('%PDF-1.7\n'), ...parts, Buffer.from('%%EOF\n')]);
const objStm = (text) => zlib.deflateSync(Buffer.from(`1 0 ${text}`));

test('PDF: dangers packed in object streams are found however the stream is written', async () => {
  const launch = objStm('<</S/Launch/F(cmd.exe)>>');
  const cases = [
    // The filter name far from the word "stream".
    pdfStream(5, `/Type/ObjStm/N 1/First 4/Filter/FlateDecode${' '.repeat(600)}`, launch),
    // A chain of filters: hex text around packed data.
    pdfStream(5, '/Type/ObjStm/N 1/First 4/Filter[/ASCIIHexDecode/FlateDecode]', Buffer.from(`${launch.toString('hex')}>`)),
    // A clean object stream first, then a bad one right after it.
    Buffer.concat([pdfStream(4, '/Type/ObjStm/N 1/First 4/Filter/FlateDecode', objStm('<</Type/Page>>')), pdfStream(5, '/Type/ObjStm/N 1/First 4/Filter/FlateDecode', launch)]),
    // The type name written with #xx escapes.
    pdfStream(5, '/Type/Obj#53tm/N 1/First 4/Filter/FlateDecode', launch),
  ];
  for (const part of cases) await refused(checkFile(pdf(part), ['pdf'], 3000000), /scripts/);
});

test('PDF: an object stream that cannot be unpacked is refused, not skipped', async () => {
  await refused(checkFile(pdf(pdfStream(5, '/Type/ObjStm/N 1/First 4/Filter/LZWDecode', Buffer.from([0x80, 0x0b, 0x60]))), ['pdf'], 3000000), /cannot be checked/);
  await refused(checkFile(pdf(pdfStream(5, '/Type/ObjStm/N 1/First 4/Filter/FlateDecode', Buffer.from('not packed data'))), ['pdf'], 3000000), /damaged/);
});

test('PDF: "/JS" inside picture data is not taken for a script', async () => {
  const jpegBytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(' x/JS y '), Buffer.from([0xff, 0xd9])]);
  const scan = pdf(
    pdfStream(5, '/Type/XObject/Subtype/Image/Width 1/Height 1/Filter/DCTDecode', jpegBytes),
    pdfStream(6, '/Type/XObject/Subtype/Image/Width 1/Height 1/Filter/FlateDecode', zlib.deflateSync(Buffer.from('ab/JS cd'))),
  );
  assert.equal((await checkFile(scan, ['pdf'], 3000000)).mime, 'application/pdf');
});

test('a short or broken zip is refused, never a server error', async () => {
  for (const n of [4, 10, 21, 22, 30]) {
    const zip = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.alloc(n - 4)]);
    await refused(checkFile(zip, ['jpg', 'png', 'pdf'], 3000000));
  }
});

test('the size message gives the real limit', async () => {
  await refused(checkFile(Buffer.alloc(3000001, 1), ['pdf'], 3000000), /limit is 3 MB/);
  await refused(checkFile(Buffer.alloc(400001, 1), ['jpg'], 400000), /limit is 0\.4 MB/);
});

test('a cleaned photo that comes out bigger than the limit is made smaller to fit', async () => {
  const noise = Buffer.alloc(600 * 600 * 3);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 7919 + (i >> 3) * 104729) & 255;
  const small = await sharp(noise, { raw: { width: 600, height: 600, channels: 3 } }).jpeg({ quality: 10 }).toBuffer();
  const f = await checkFile(small, ['jpg', 'png'], small.length);
  assert.equal(f.mime, 'image/jpeg');
  assert.ok(f.data.length <= small.length);
});

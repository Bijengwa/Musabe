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
    Buffer.concat([Buffer.from(`%PDF-1.5\n5 0 obj<</Filter/FlateDecode/Length ${packed.length}>>stream\n`), packed, Buffer.from('\nendstream endobj')]),
  ];
  for (const pdf of bad) await refused(checkFile(pdf, ['pdf'], 3000000), /scripts/);
  await refused(checkFile(Buffer.from('%PDF-1.4\ntrailer<</Encrypt 9 0 R>>'), ['pdf'], 3000000), /Password/);
});

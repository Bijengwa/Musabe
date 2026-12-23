// Excel uploads with macros, ActiveX, embedded programs or odd paths inside are refused before they are read (2026-12-16).
const test = require('node:test');
const assert = require('node:assert');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');
const { checkXlsx } = require('../src/lib/excel');

async function workbook() {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('Items').addRow(['Item', 'Qty']);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
async function withPart(name, data) {
  const zip = await JSZip.loadAsync(await workbook());
  zip.file(name, data, { createFolders: false });
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
const refused = (buf, re) => assert.throws(() => checkXlsx(buf), (e) => e.status === 400 && re.test(e.message));

test('an ordinary workbook passes, also with printer settings', async () => {
  checkXlsx(await workbook());
  checkXlsx(await withPart('xl/printerSettings/printerSettings1.bin', Buffer.alloc(100)));
});

test('macros, ActiveX and embedded programs are refused', async () => {
  refused(await withPart('xl/vbaProject.bin', Buffer.from('macro')), /macros or hidden programs/);
  refused(await withPart('xl/activeX/activeX1.xml', '<x/>'), /macros or hidden programs/);
  refused(await withPart('xl/embeddings/oleObject1.bin', Buffer.from('MZ')), /macros or hidden programs/);
});

test('parts with odd paths are refused', async () => {
  refused(await withPart('../../etc/evil.sh', 'x'), /damaged/);
  refused(await withPart('/etc/evil.sh', 'x'), /damaged/);
  refused(await withPart('xl\\evil.xml', 'x'), /damaged/);
});

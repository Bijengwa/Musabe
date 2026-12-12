// Uploaded files are checked here before they are saved (2026-12-12).
//
// checkFile(buffer, allow, maxBytes) is the one call the routes use. It looks at the real content, never the name or the
// Content-Type the browser sent:
// - the real type from the first bytes (a script renamed .jpg is refused);
// - photos are opened and saved again (sharp), so only the picture is kept: hidden code, extra data after the
//   picture and EXIF/GPS details are dropped; a file that is not a real photo fails here;
// - PDFs with scripts, launch actions, files inside, forms that send data, or a password are refused (packed
//   parts of the PDF are unpacked, with a limit, and checked too);
// - Word/Excel files: macros, ActiveX, embedded programs, a remote template, "zip bombs" and strange paths are refused;
//   old .doc/.xls are refused (they can hide macros);
// - a virus scan with ClamAV when CLAMAV_HOST (or CLAMAV_SOCKET) is set. UPLOAD_VIRUS_SCAN=required refuses uploads
//   while no scanner is set up. A scanner that is set up but not answering refuses the upload.
// The same checker is used in the other apps (yahzel: node/src/shared/uploadGuard.ts).
/**
 * Upload guard: every uploaded file goes through here before it is stored.
 *
 * What it does, in order:
 *  1. Decides the real type from the file's own bytes. The file name and the
 *     Content-Type the browser sent are never trusted.
 *  2. Refuses any type the feature did not allow, and anything over the size cap.
 *  3. Checks inside the file:
 *     - pictures are decoded and re-encoded (sharp), which throws away hidden
 *       data, scripts and EXIF/GPS; a file that is not a real picture fails here;
 *     - PDFs are refused if they carry JavaScript, launch actions, embedded files
 *       or forms that submit somewhere, and if they are password-locked;
 *     - Word/Excel/PowerPoint files (.docx/.xlsx/.pptx) are unpacked with hard
 *       limits (no zip bombs, no "../" paths) and refused if they carry macros,
 *       ActiveX, embedded programs or a remote template;
 *     - old .doc/.xls files are refused (they can hide macros);
 *     - plain text/CSV must be real UTF-8 text and must not be a web page.
 *  4. Scans with ClamAV when CLAMAV_HOST (or CLAMAV_SOCKET) is set.
 *     UPLOAD_VIRUS_SCAN=required refuses every upload when no scanner is set up.
 *     If a scanner is set up but cannot be reached, the upload is refused.
 *
 * The caller then stores the returned bytes under a random name, with the
 * returned extension and type, and serves them with `downloadHeaders()`.
 */
const net = require("node:net");
const zlib = require("node:zlib");
const MIME = {
    jpg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    gif: "image/gif",
    pdf: "application/pdf",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    txt: "text/plain; charset=utf-8",
    csv: "text/csv; charset=utf-8",
    mp3: "audio/mpeg",
    m4a: "audio/mp4",
    mp4: "video/mp4",
    webm: "video/webm",
    ogg: "audio/ogg",
    wav: "audio/wav",
};
const IMAGES = ["jpg", "png", "webp"];
const DOCUMENTS = ["pdf", "docx", "xlsx", "pptx", "txt", "csv"];
class UploadRejected extends Error {
    status;
    constructor(message, status = 400) {
        super(message);
        this.name = "UploadRejected";
        this.status = status;
    }
}
/* ------------------------------------------------------------- detection */
const startsWith = (buf, bytes, at = 0) => buf.length >= at + bytes.length && bytes.every((b, i) => buf[at + i] === b);
const ascii = (buf, start, end) => buf.subarray(start, Math.min(end, buf.length)).toString("latin1");
/** The real type, from the first bytes of the file. */
function detectKind(buf) {
    if (startsWith(buf, [0xff, 0xd8, 0xff]))
        return "jpg";
    if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
        return "png";
    if (ascii(buf, 0, 6) === "GIF87a" || ascii(buf, 0, 6) === "GIF89a")
        return "gif";
    if (ascii(buf, 0, 4) === "RIFF" && ascii(buf, 8, 12) === "WEBP")
        return "webp";
    if (ascii(buf, 0, 4) === "RIFF" && ascii(buf, 8, 12) === "WAVE")
        return "wav";
    if (ascii(buf, 0, 5) === "%PDF-")
        return "pdf";
    if (startsWith(buf, [0x50, 0x4b, 0x03, 0x04]))
        return "zip";
    if (startsWith(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))
        return "ole";
    if (ascii(buf, 0, 2) === "MZ" || startsWith(buf, [0x7f, 0x45, 0x4c, 0x46]))
        return "exe";
    if (ascii(buf, 0, 4) === "OggS")
        return "ogg";
    if (startsWith(buf, [0x1a, 0x45, 0xdf, 0xa3]))
        return "webm";
    if (ascii(buf, 4, 8) === "ftyp") {
        const brand = ascii(buf, 8, 12);
        return brand.startsWith("M4A") ? "m4a" : "mp4";
    }
    if (ascii(buf, 0, 3) === "ID3" ||
        (buf.length > 2 && buf[0] === 0xff && ((buf[1] ?? 0) & 0xe0) === 0xe0))
        return "mp3";
    return "unknown";
}
/**
 * Unpacks a zip with hard limits. The sizes written inside a zip can lie, so
 * every part is really inflated with a cap, before any other code reads it.
 */
function readZip(buf, maxUnpacked, maxEntries = 5000) {
    const damaged = () => new UploadRejected("This file is damaged. Open it and save it again.");
    const tooBig = () => new UploadRejected("This file is too big when unpacked.");
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) {
            eocd = i;
            break;
        }
    }
    if (eocd < 0)
        throw damaged();
    const count = buf.readUInt16LE(eocd + 10);
    if (count === 0xffff || count > maxEntries)
        throw tooBig();
    let ptr = buf.readUInt32LE(eocd + 16);
    let total = 0;
    const entries = [];
    for (let n = 0; n < count; n++) {
        if (ptr + 46 > buf.length || buf.readUInt32LE(ptr) !== 0x02014b50)
            throw damaged();
        const flags = buf.readUInt16LE(ptr + 8);
        const method = buf.readUInt16LE(ptr + 10);
        const packed = buf.readUInt32LE(ptr + 20);
        const local = buf.readUInt32LE(ptr + 42);
        const nameLen = buf.readUInt16LE(ptr + 28);
        const name = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString("utf8");
        if (flags & 0x1)
            throw new UploadRejected("Password-locked files are not accepted. Remove the password and upload again.");
        if (packed === 0xffffffff || local === 0xffffffff)
            throw tooBig();
        if (name.includes("..") ||
            name.startsWith("/") ||
            name.includes("\\") ||
            /^[A-Za-z]:/.test(name))
            throw damaged();
        if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50)
            throw damaged();
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        if (start + packed > buf.length)
            throw damaged();
        let data;
        if (method === 0)
            data = buf.subarray(start, start + packed);
        else if (method === 8) {
            try {
                data = zlib.inflateRawSync(buf.subarray(start, start + packed), {
                    maxOutputLength: maxUnpacked - total + 1,
                });
            }
            catch (e) {
                throw e.code === "ERR_BUFFER_TOO_LARGE" ? tooBig() : damaged();
            }
        }
        else
            throw damaged();
        total += data.length;
        if (total > maxUnpacked)
            throw tooBig();
        entries.push({ name, data });
        ptr += 46 + nameLen + buf.readUInt16LE(ptr + 30) + buf.readUInt16LE(ptr + 32);
    }
    return entries;
}
/** Which office type a zip is, or null when it is some other zip. */
function officeKind(entries) {
    const names = new Set(entries.map((e) => e.name));
    if (!names.has("[Content_Types].xml"))
        return null;
    if (names.has("word/document.xml"))
        return "docx";
    if (names.has("xl/workbook.xml"))
        return "xlsx";
    if (names.has("ppt/presentation.xml"))
        return "pptx";
    return null;
}
/** Macros, ActiveX, embedded programs and remote templates make an office file unsafe. */
function checkOffice(entries) {
    for (const { name, data } of entries) {
        const lower = name.toLowerCase();
        if (lower.endsWith("vbaproject.bin") ||
            lower.endsWith("vbadata.xml") ||
            lower.includes("/activex/")) {
            throw new UploadRejected("Files with macros are not accepted. Save it as a normal file without macros and upload again.");
        }
        if (lower.includes("/embeddings/") &&
            !/\.(png|jpe?g|gif|emf|wmf|xlsx|docx|pptx)$/.test(lower)) {
            throw new UploadRejected("Files with embedded programs or objects are not accepted.");
        }
        if (lower === "[content_types].xml" && /macroEnabled|vbaProject/i.test(data.toString("utf8"))) {
            throw new UploadRejected("Files with macros are not accepted. Save it as a normal file without macros and upload again.");
        }
        if (lower.endsWith(".rels")) {
            const xml = data.toString("utf8");
            const external = /<Relationship\b[^>]*>/gi;
            for (const tag of xml.match(external) ?? []) {
                if (/TargetMode\s*=\s*"External"/i.test(tag) &&
                    /\/(attachedTemplate|oleObject|subDocument|frame)"/i.test(tag)) {
                    throw new UploadRejected("This file loads content from the internet when opened, so it is not accepted.");
                }
            }
        }
    }
}
/* ------------------------------------------------------------------- pdf */
const PDF_DANGER = [
    "/JavaScript",
    "/JS",
    "/Launch",
    "/EmbeddedFile",
    "/EmbeddedFiles",
    "/RichMedia",
    "/XFA",
    "/SubmitForm",
    "/ImportData",
    "/GoToE",
    "/GoToR",
];
/** PDF names can be written with #xx escapes (/J#61vaScript); undo that before matching. */
const unescapeNames = (s) => s.replace(/#([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
function pdfDanger(text) {
    const t = unescapeNames(text);
    for (const name of PDF_DANGER) {
        // A name ends at whitespace or a delimiter, so /JS does not match /JSomething.
        const re = new RegExp(`${name.replace("/", "\\/")}(?![A-Za-z0-9])`);
        if (re.test(t))
            return name;
    }
    return null;
}
/**
 * Refuses PDFs that can run code or carry hidden files. Compressed streams
 * (where object streams hide dictionaries) are inflated with a cap and checked too.
 */
function checkPdf(buf, maxInflated = 100 * 1024 * 1024) {
    const raw = buf.toString("latin1");
    if (/\/Encrypt(?![A-Za-z0-9])/.test(unescapeNames(raw))) {
        throw new UploadRejected("Password-locked PDFs are not accepted. Remove the password and upload again.");
    }
    let found = pdfDanger(raw);
    let budget = maxInflated;
    const streamRe = /stream\r?\n/g;
    while (!found) {
        const m = streamRe.exec(raw);
        if (!m)
            break;
        const start = m.index + m[0].length;
        const end = raw.indexOf("endstream", start);
        if (end < 0)
            break;
        const head = raw.slice(Math.max(0, m.index - 400), m.index);
        if (/\/FlateDecode/.test(head) && budget > 0) {
            try {
                const out = zlib.inflateSync(buf.subarray(start, end), { maxOutputLength: budget });
                budget -= out.length;
                found = pdfDanger(out.toString("latin1"));
            }
            catch {
                // A stream we cannot inflate is left to the virus scanner; most are images.
            }
        }
        streamRe.lastIndex = end;
    }
    if (found) {
        throw new UploadRejected("This PDF contains scripts, attachments or actions, so it is not accepted. Print it to a new PDF and upload that.");
    }
}
/* ------------------------------------------------------------------ text */
function checkText(buf) {
    if (buf.subarray(0, 8192).includes(0))
        throw new UploadRejected("This is not a text file.");
    // stream: true, so a letter cut in half at byte 4096 is not counted as broken.
    const text = new TextDecoder("utf-8", { fatal: false }).decode(buf.subarray(0, 4096), {
        stream: true,
    });
    if (text.includes("�"))
        throw new UploadRejected("This text file is not saved as UTF-8. Save it as UTF-8 and upload again.");
    const head = text.replace(/^﻿/, "").trimStart().slice(0, 512).toLowerCase();
    if (/^<(!doctype|html|head|body|script|svg|\?xml|iframe|object)/.test(head)) {
        throw new UploadRejected("Web pages and SVG files are not accepted.");
    }
}
let sharpLoader = null;
async function loadSharp() {
    sharpLoader ??= Promise.resolve().then(() => require("sharp")).then((m) => (m.default ?? m));
    return sharpLoader;
}
/**
 * Decodes and re-encodes a picture. Only the pixels survive: comments,
 * EXIF/GPS, appended data and anything else hidden in the file are dropped.
 * PNG stays PNG (keeps transparency); everything else becomes JPEG.
 */
async function reencodeImage(buf, kind, maxSide = 2048, maxPixels = 40_000_000) {
    const sharp = await loadSharp();
    try {
        const pipeline = sharp(buf, { limitInputPixels: maxPixels, failOn: "error", animated: false })
            .rotate()
            .resize(maxSide, maxSide, { fit: "inside", withoutEnlargement: true });
        if (kind === "png")
            return { kind: "png", data: await pipeline.png({ compressionLevel: 9 }).toBuffer() };
        return { kind: "jpg", data: await pipeline.jpeg({ quality: 85, mozjpeg: true }).toBuffer() };
    }
    catch {
        throw new UploadRejected("This is not a real picture, or it is damaged.");
    }
}
function scanMode() {
    const v = String(process.env.UPLOAD_VIRUS_SCAN ?? "").toLowerCase();
    return v === "off" || v === "required" ? v : "optional";
}
function virusScannerConfigured() {
    return Boolean(process.env.CLAMAV_HOST || process.env.CLAMAV_SOCKET);
}
/**
 * Sends the bytes to clamd (ClamAV daemon) with INSTREAM and waits for the verdict.
 * Resolves with the virus name, or null when clean.
 */
function clamdScan(buf, timeoutMs = 30_000) {
    return new Promise((resolve, reject) => {
        const socket = process.env.CLAMAV_SOCKET
            ? net.createConnection(process.env.CLAMAV_SOCKET)
            : net.createConnection(Number(process.env.CLAMAV_PORT || 3310), process.env.CLAMAV_HOST);
        const chunks = [];
        socket.setTimeout(timeoutMs, () => socket.destroy(new Error("ClamAV timed out")));
        socket.on("error", reject);
        socket.on("data", (d) => chunks.push(d));
        socket.on("close", () => {
            const reply = Buffer.concat(chunks).toString("utf8").replace(/\0/g, "").trim();
            if (/:\s*OK$/.test(reply))
                return resolve(null);
            const hit = /:\s*(.+)\s+FOUND$/.exec(reply);
            if (hit)
                return resolve(hit[1] ?? "virus");
            reject(new Error(`ClamAV gave no verdict: ${reply.slice(0, 200)}`));
        });
        socket.on("connect", () => {
            socket.write("zINSTREAM\0");
            const size = 64 * 1024;
            for (let i = 0; i < buf.length; i += size) {
                const part = buf.subarray(i, i + size);
                const len = Buffer.alloc(4);
                len.writeUInt32BE(part.length);
                socket.write(len);
                socket.write(part);
            }
            socket.write(Buffer.alloc(4));
        });
    });
}
async function scanForViruses(buf) {
    const mode = scanMode();
    if (mode === "off")
        return;
    if (!virusScannerConfigured()) {
        if (mode === "required")
            throw new UploadRejected("Uploads are paused: the virus scanner is not set up.", 503);
        return;
    }
    let virus;
    try {
        virus = await clamdScan(buf);
    }
    catch {
        // Fail closed: a scanner that is set up but down must not let files through.
        throw new UploadRejected("The virus scanner is not answering. Try again in a few minutes.", 503);
    }
    if (virus)
        throw new UploadRejected("This file contains a virus and was refused.");
}
/* ------------------------------------------------------------------ main */
const NAMES = {
    jpg: "JPG",
    png: "PNG",
    webp: "WebP",
    gif: "GIF",
    pdf: "PDF",
    docx: "Word (.docx)",
    xlsx: "Excel (.xlsx)",
    pptx: "PowerPoint (.pptx)",
    txt: "text",
    csv: "CSV",
    mp3: "MP3",
    m4a: "M4A",
    mp4: "MP4",
    webm: "WebM",
    ogg: "OGG",
    wav: "WAV",
};
function allowedList(allow) {
    return [...new Set(allow.map((k) => NAMES[k]))].join(", ");
}
/**
 * Checks one uploaded file. Throws UploadRejected with a message that can be
 * shown to the person, or returns what to store.
 *
 * `claimedName` is only used to tell txt from csv (both are plain text).
 */
async function checkUpload(buf, opts, claimedName = "") {
    if (!Buffer.isBuffer(buf) || buf.length === 0)
        throw new UploadRejected("No file was received.");
    if (buf.length > opts.maxBytes) {
        throw new UploadRejected(`The file is too big. The limit is ${Math.floor(opts.maxBytes / (1024 * 1024)) || 1} MB.`, 413);
    }
    const refuse = () => new UploadRejected(`This file type is not accepted here. Allowed: ${allowedList(opts.allow)}.`, 415);
    const detected = detectKind(buf);
    let kind;
    if (detected === "exe" || detected === "ole") {
        throw detected === "ole"
            ? new UploadRejected("Old Office files (.doc, .xls, .ppt) are not accepted because they can hide macros. Save as .docx, .xlsx or .pptx.", 415)
            : refuse();
    }
    if (detected === "zip") {
        const entries = readZip(buf, opts.maxUnpackedBytes ?? 100 * 1024 * 1024);
        const office = officeKind(entries);
        if (!office || !opts.allow.includes(office))
            throw refuse();
        checkOffice(entries);
        kind = office;
    }
    else if (detected === "unknown") {
        const textKind = /\.csv$/i.test(claimedName) ? "csv" : "txt";
        if (!opts.allow.includes(textKind))
            throw refuse();
        checkText(buf);
        kind = textKind;
    }
    else {
        if (!opts.allow.includes(detected))
            throw refuse();
        kind = detected;
    }
    if (kind === "pdf")
        checkPdf(buf);
    let data = buf;
    if (kind === "jpg" || kind === "png" || kind === "webp" || kind === "gif") {
        const out = await reencodeImage(buf, kind, opts.maxImageSide, opts.maxImagePixels);
        kind = out.kind;
        data = out.data;
    }
    await scanForViruses(data);
    return { kind, ext: kind, mime: MIME[kind], data };
}
/**
 * Headers for sending a stored upload back. Pictures may show inline; every
 * other type downloads as a file, so a browser never opens it as a page.
 */
function downloadHeaders(mime, fileName) {
    const inline = /^image\/(jpeg|png|webp|gif)$/.test(mime);
    const safe = fileName.replace(/[^\w .()-]/g, "_").slice(0, 150) || "file";
    return {
        "Content-Type": mime,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(fileName.slice(0, 150))}`,
    };
}

const { HttpError } = require('./util');

/**
 * Check an uploaded file. allow: the kinds this place accepts, e.g. ['jpg', 'png', 'pdf'].
 * Returns { kind, ext, mime, data }: save data (photos are the cleaned copy) and mime, never the browser's.
 * A refused file becomes an HttpError with a message for the person.
 */
async function checkFile(buffer, allow, maxBytes, opts = {}) {
  try {
    return await checkUpload(buffer, { allow, maxBytes, ...opts }, opts.fileName || '');
  } catch (e) {
    if (e instanceof UploadRejected) throw new HttpError(e.status === 503 ? 503 : 400, e.message);
    throw e;
  }
}

module.exports = { checkFile, checkUpload, UploadRejected, downloadHeaders, detectKind, checkPdf };

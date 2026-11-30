import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

const desktopRequire = NodeModule.createRequire(
  new URL("../apps/desktop/package.json", import.meta.url),
);
const builderRequire = NodeModule.createRequire(desktopRequire.resolve("electron-builder"));
const { buildBlockMap } = builderRequire("app-builder-lib/out/targets/blockmap/blockmap.js");

const MAX_APK_BYTES = 300 * 1024 * 1024;
const MAX_RECORDS = 65_536;
const digest = (bytes) => NodeCrypto.createHash("sha256").update(bytes).digest("hex");

async function readApk(path) {
  const info = await NodeFSP.stat(path);
  if (!info.isFile() || info.size < 1 || info.size > MAX_APK_BYTES) {
    throw new Error("Unsupported APK size");
  }
  const bytes = await NodeFSP.readFile(path);
  if (bytes.length !== info.size) throw new Error("APK size changed while reading");
  return bytes;
}

function readBlocks(map, total) {
  const file = map.files?.[0];
  if (
    map.version !== "2" ||
    map.files.length !== 1 ||
    !Array.isArray(file?.sizes) ||
    !Array.isArray(file.checksums) ||
    file.sizes.length !== file.checksums.length ||
    file.sizes.length > MAX_RECORDS
  )
    throw new Error("Invalid APK block map");

  let offset = 0;
  const blocks = file.sizes.map((length, index) => {
    const checksum = file.checksums[index];
    if (
      !Number.isInteger(length) ||
      length < 1 ||
      offset + length > total ||
      typeof checksum !== "string"
    ) {
      throw new Error("Invalid APK block");
    }
    const block = { offset, length, checksum };
    offset += length;
    return block;
  });
  if (offset !== total) throw new Error("APK block map does not cover the file");
  return blocks;
}

async function blocksFor(apk, output) {
  const bytes = await readApk(apk);
  const blockmap = await buildBlockMap(apk, "gzip", output);
  const loadedSha512 = NodeCrypto.createHash("sha512").update(bytes).digest("base64");
  if (blockmap.sha512 !== loadedSha512) throw new Error("APK changed during delta generation");
  const map = JSON.parse(NodeZlib.gunzipSync(await NodeFSP.readFile(output)).toString("utf8"));
  return { bytes, blocks: readBlocks(map, bytes.length) };
}

function encodeDelta(previous, next) {
  const baseBlocks = new Map(previous.blocks.map((block) => [block.checksum, block]));
  const records = [];
  for (const block of next.blocks) {
    const targetBytes = next.bytes.subarray(block.offset, block.offset + block.length);
    const base = baseBlocks.get(block.checksum);
    const source =
      base?.length === block.length &&
      targetBytes.equals(previous.bytes.subarray(base.offset, base.offset + base.length))
        ? base.offset
        : -1;
    const previousRecord = records.at(-1);
    if (
      previousRecord &&
      (source === -1
        ? previousRecord.source === -1
        : previousRecord.source !== -1 && previousRecord.source + previousRecord.length === source)
    ) {
      previousRecord.length += block.length;
    } else {
      records.push({ source, start: block.offset, length: block.length });
    }
  }
  const patchBytes =
    8 + records.reduce((sum, record) => sum + 8 + (record.source === -1 ? record.length : 0), 0);
  if (patchBytes >= next.bytes.length) return null;

  const patch = Buffer.allocUnsafe(patchBytes);
  patch.write("HYD1", 0, "ascii");
  patch.writeUInt32BE(records.length, 4);
  let position = 8;
  for (const record of records) {
    patch.writeInt32BE(record.source, position);
    patch.writeUInt32BE(record.length, position + 4);
    position += 8;
    if (record.source === -1) {
      next.bytes.copy(patch, position, record.start, record.start + record.length);
      position += record.length;
    }
  }
  return patch;
}

const [base, target, output] = process.argv.slice(2);
if (!base || !target || !output)
  throw new Error("Pass a base APK, target APK, and delta output path");

const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "harnessy-fork-apk-delta-"));
const baseMap = NodePath.join(directory, "base.blockmap");
const targetMap = NodePath.join(directory, "target.blockmap");
try {
  const previous = await blocksFor(base, baseMap);
  const next = await blocksFor(target, targetMap);
  const delta = encodeDelta(previous, next);
  if (delta === null) {
    process.stdout.write("null\n");
  } else {
    await NodeFSP.writeFile(output, delta, { flag: "wx" });
    process.stdout.write(
      JSON.stringify({
        baseSha256: digest(previous.bytes),
        targetSha256: digest(next.bytes),
        bytes: delta.length,
        sha256: digest(delta),
      }) + "\n",
    );
  }
} finally {
  for (const map of [baseMap, targetMap]) {
    await NodeFSP.unlink(map).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
  await NodeFSP.rmdir(directory);
}

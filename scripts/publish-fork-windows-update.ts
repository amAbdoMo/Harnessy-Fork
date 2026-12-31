// @effect-diagnostics nodeBuiltinImport:off -- Publication needs a Node streaming hash and an exclusive file handle for the manifest lock.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { fromYaml } from "@t3tools/shared/schemaYaml";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Schema from "effect/Schema";
import { FORK_WINDOWS_UPDATE_DIRECTORY } from "../apps/desktop/src/updates/ForkWindowsUpdateFeed.ts";

const manifestName = "latest.yml";
const decodeManifest = Schema.decodeUnknownSync(
  fromYaml(
    Schema.Struct({
      version: Schema.String,
      path: Schema.String,
      sha512: Schema.String,
      files: Schema.Array(
        Schema.Struct({ url: Schema.String, sha512: Schema.String, size: Schema.Number }),
      ),
    }),
  ),
);

async function sha512(path: string): Promise<string> {
  const hash = NodeCrypto.createHash("sha512");
  for await (const chunk of NodeFS.createReadStream(path)) hash.update(chunk);
  return hash.digest("base64");
}

async function readPublishedManifest(path: string) {
  try {
    return decodeManifest(await NodeFSP.readFile(path, "utf8"));
  } catch (cause) {
    if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") return null;
    throw cause;
  }
}

async function publish(artifacts: string, state: string) {
  if (!(await NodeFSP.stat(NodePath.join(state, "environment-id"))).isFile()) {
    throw new Error("Select the existing Harnessy fork userdata directory.");
  }

  const raw = await NodeFSP.readFile(NodePath.join(artifacts, manifestName), "utf8");
  const release = decodeManifest(raw);
  const installer = `Harnessy-${release.version}-x64.exe`;
  if (!/^\d+\.\d+\.\d+$/.test(release.version) || release.path !== installer) {
    throw new Error("Expected the stable manifest from a Harnessy Windows x64 installer build.");
  }

  const oldArtifact = NodePath.join(artifacts, installer);
  const [file] = release.files;
  if (
    release.files.length !== 1 ||
    !file ||
    file.url !== installer ||
    file.sha512 !== release.sha512 ||
    file.size !== (await NodeFSP.stat(oldArtifact)).size ||
    release.sha512 !== (await sha512(oldArtifact))
  ) {
    throw new Error("The installer does not match the build manifest.");
  }

  const blockmap = `${installer}.blockmap`;
  const mapFile = NodePath.join(artifacts, blockmap);
  if ((await NodeFSP.stat(mapFile)).size === 0) throw new Error("The installer blockmap is empty.");
  const directory = NodePath.join(state, FORK_WINDOWS_UPDATE_DIRECTORY);
  await NodeFSP.mkdir(directory, { recursive: true });
  const manifest = NodePath.join(directory, manifestName);
  const lockPath = NodePath.join(directory, ".publish.lock");
  const names = [installer, blockmap, manifestName];
  const staging = await NodeFSP.mkdtemp(NodePath.join(directory, ".publish-"));
  try {
    await NodeFSP.copyFile(oldArtifact, NodePath.join(staging, installer));
    await NodeFSP.copyFile(mapFile, NodePath.join(staging, blockmap));
    if ((await sha512(NodePath.join(staging, installer))) !== release.sha512) {
      throw new Error("The installer changed during publication.");
    }
    await NodeFSP.writeFile(NodePath.join(staging, manifestName), raw);
    const lock = await NodeFSP.open(lockPath, "wx");
    try {
      const previous = await readPublishedManifest(manifest);
      if (previous && compareSemverVersions(release.version, previous.version) <= 0) {
        throw new Error("Publish a Windows version newer than the current release.");
      }
      for (const name of names)
        await NodeFSP.rename(NodePath.join(staging, name), NodePath.join(directory, name));
    } finally {
      await lock.close();
      await NodeFSP.rm(lockPath);
    }
    process.stdout.write(
      `Harnessy Windows ${release.version} is available from the private update feed.\n`,
    );
  } finally {
    await Promise.all(
      names.map((name) => NodeFSP.rm(NodePath.join(staging, name), { force: true })),
    );
    await NodeFSP.rmdir(staging);
  }
}

if (import.meta.main) {
  const [, , artifacts, state] = process.argv;
  if (!artifacts || !state) {
    process.stderr.write(
      "Usage: node scripts/publish-fork-windows-update.ts <artifact directory> <fork userdata>\n",
    );
    process.exitCode = 1;
  } else {
    await publish(artifacts, state);
  }
}

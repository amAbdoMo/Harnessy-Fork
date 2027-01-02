import * as Schema from "effect/Schema";
import * as Crypto from "expo-crypto";
import { fetch } from "expo/fetch";
import * as SecureStore from "expo-secure-store";
import { randomHex } from "../../lib/uuid";

const endpoint = "https://harnessy.abdom.me/harnessy-cloud/v1";
const storageKey = "harnessy.project.v1";
const deviceToken = /^hc_[A-Za-z0-9_-]{43}$/;
const labelKey = storageKey + ".repository";
const invitation = /^hi_[A-Za-z0-9_-]{43}$/;
const revision = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/));
const taskId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/));
const digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const task = Schema.Struct({
  id: taskId,
  title: Schema.String,
  created: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 253402300799 })),
  ),
  path: Schema.String,
  revision,
  status: Schema.String,
  decision: Schema.NullOr(Schema.String),
  patch_sha256: Schema.NullOr(digest),
  account: Schema.NullOr(Schema.String),
  model: Schema.optional(Schema.NullOr(Schema.String)),
  effort: Schema.optional(Schema.NullOr(Schema.String)),
  reason: Schema.NullOr(Schema.String),
  pr_number: Schema.NullOr(Schema.Number),
});
const cloudModel = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  efforts: Schema.Array(Schema.String),
  default_effort: Schema.optional(Schema.String),
});
const project = Schema.Struct({
  repository: Schema.String,
  files: Schema.Array(Schema.String),
  max_files: Schema.Int,
  tasks: Schema.Array(task),
  models: Schema.optional(Schema.Array(cloudModel)),
  accounts: Schema.optional(
    Schema.Array(
      Schema.Struct({
        name: Schema.String,
        available: Schema.optional(Schema.Boolean),
        windows: Schema.optional(
          Schema.Array(
            Schema.Struct({
              used: Schema.Number,
              minutes: Schema.optional(Schema.NullOr(Schema.Number)),
              reset: Schema.optional(Schema.NullOr(Schema.Number)),
            }),
          ),
        ),
      }),
    ),
  ),
});
const preview = Schema.Struct({
  id: taskId,
  sha: digest,
  patch: Schema.String,
  decision: Schema.NullOr(Schema.String),
});
export type CloudProject = typeof project.Type;
export type CloudTask = typeof task.Type;
export type CloudModel = typeof cloudModel.Type;
export type CloudPatch = typeof preview.Type;
export class GatewayError extends Schema.TaggedError<GatewayError>()("GatewayError", {
  message: Schema.String,
}) {}

export const isGatewayError = Schema.is(GatewayError);

async function request<T>(token: string, body: Record<string, unknown>, schema: Schema.Codec<T>) {
  if (!(body.action === "redeem" ? invitation : deviceToken).test(token))
    throw new GatewayError({ message: "auth" });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(body),
    });
    if (response.status === 401) throw new GatewayError({ message: "auth" });
    if (response.status === 400) throw new GatewayError({ message: "rejected" });
    if (!response.ok) throw new GatewayError({ message: "offline" });
    return Schema.decodeUnknownSync(schema)(await response.json());
  } finally {
    clearTimeout(timer);
  }
}

export function invitationCode(value: string) {
  const code = value.trim().replace(/^harnessy-cloud:v1\|https:\/\/harnessy\.abdom\.me\|/, "");
  return invitation.test(code) ? code : null;
}

export function initialSelection(project: Pick<CloudProject, "files" | "max_files">) {
  return project.files.length <= Math.min(2, project.max_files) ? [...project.files] : [];
}

export async function connectProject(code: string) {
  const value = invitationCode(code);
  if (!value) throw new GatewayError({ message: "auth" });
  const token = (
    await request(value, { action: "redeem" }, Schema.Struct({ token: Schema.String }))
  ).token;
  if (!deviceToken.test(token)) throw new GatewayError({ message: "auth" });
  await SecureStore.setItemAsync(storageKey, token, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  return token;
}
export const savedProject = () => SecureStore.getItemAsync(storageKey);
export const savedRepository = () => SecureStore.getItemAsync(labelKey);
export async function rememberRepository(repository: string) {
  if ((await savedRepository()) !== repository) {
    await SecureStore.setItemAsync(labelKey, repository, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  }
}
export async function forgetProject() {
  await SecureStore.deleteItemAsync(labelKey);
  await SecureStore.deleteItemAsync(storageKey);
}
export const syncProject = (token: string) => request(token, { action: "sync" }, project);
const latestCommit = (token: string) =>
  request(token, { action: "head" }, Schema.Struct({ revision }));
export async function queueTask(
  token: string,
  paths: readonly string[],
  instruction: string,
  account: string,
  options?: { readonly model?: string; readonly effort?: string },
) {
  const text = instruction.trim();
  if (!text || text.includes("\0") || new TextEncoder().encode(text).length > 4096)
    throw new GatewayError({ message: "instruction" });
  const { revision: base } = await latestCommit(token).catch((error: unknown) => {
    if (isGatewayError(error) && error.message !== "offline") throw error;
    throw new GatewayError({ message: "headOffline" });
  });
  return request(
    token,
    {
      action: "submit",
      revision: base,
      paths,
      instruction: text,
      request: randomHex(16),
      ...(account ? { account } : {}),
      ...(options?.model ? { model: options.model } : {}),
      ...(options?.effort ? { effort: options.effort } : {}),
    },
    Schema.Struct({ id: taskId }),
  );
}
export async function loadPatch(token: string, row: CloudTask) {
  const data = await request(token, { action: "preview", id: row.id }, preview);
  if (
    data.id !== row.id ||
    data.sha !== row.patch_sha256 ||
    (await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, data.patch)) !== data.sha
  )
    throw new GatewayError({ message: "changed" });
  return data;
}
export async function reviewPatch(
  token: string,
  patch: CloudPatch,
  decision: "approved" | "rejected",
) {
  if (patch.decision !== null) throw new GatewayError({ message: "changed" });
  const result = await request(
    token,
    { action: "review", id: patch.id, sha: patch.sha, decision },
    Schema.Struct({ id: taskId, decision: Schema.String }),
  );
  if (result.id !== patch.id || result.decision !== decision)
    throw new GatewayError({ message: "changed" });
}
export const cancelTask = (token: string, id: string) =>
  request(token, { action: "cancel", id }, Schema.Struct({ id: taskId }));

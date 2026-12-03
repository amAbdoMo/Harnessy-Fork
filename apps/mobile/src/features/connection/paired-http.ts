import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { DpopProof } from "@t3tools/client-runtime/relay";
import * as Effect from "effect/Effect";

import { layer as mobileDpopLayer, loadOrCreateProofKey } from "../cloud/dpop";

export async function pairedRequestHeaders(
  authorization: NonNullable<PreparedConnection["httpAuthorization"]>,
  url: string,
  method: "GET" | "POST",
): Promise<Record<string, string>> {
  if (authorization._tag === "Bearer") return { Authorization: `Bearer ${authorization.token}` };
  const { accessToken } = authorization;
  const proof = await Effect.runPromise(
    Effect.gen(function* () {
      const key = yield* loadOrCreateProofKey();
      return yield* DpopProof.createProof({ method, url, key, accessToken });
    }).pipe(Effect.provide(mobileDpopLayer)),
  );
  return { Authorization: `DPoP ${accessToken}`, DPoP: proof };
}

import * as Schema from "effect/Schema";

import { McpServerName } from "./agentTools.ts";
import { IsoDateTime, ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const McpServerCheckState = Schema.Literals([
  "ok",
  "error",
  "needs-sign-in",
  "missing-variable",
]);
export const McpServerTool = Schema.Struct({
  name: TrimmedNonEmptyString,
  title: Schema.optionalKey(TrimmedNonEmptyString),
  description: Schema.optionalKey(Schema.String),
});
export type McpServerTool = typeof McpServerTool.Type;

export const McpServerCheckInput = Schema.Struct({
  name: McpServerName,
  projectId: Schema.optionalKey(ProjectId),
});
export type McpServerCheckInput = typeof McpServerCheckInput.Type;
export const McpServerCheck = Schema.Struct({
  ...McpServerCheckInput.fields,
  state: McpServerCheckState,
  checkedAt: IsoDateTime,
  toolCount: Schema.optionalKey(Schema.Int),
  serverInfo: Schema.optionalKey(
    Schema.Struct({
      name: Schema.String,
      version: Schema.optionalKey(Schema.String),
    }),
  ),
  message: Schema.optionalKey(Schema.String),
});
export type McpServerCheck = typeof McpServerCheck.Type;

export const McpServerCheckResult = Schema.Struct({
  check: McpServerCheck,
  tools: Schema.Array(McpServerTool),
});
export type McpServerCheckResult = typeof McpServerCheckResult.Type;

export const McpServerChecksInput = Schema.Struct({
  projectId: Schema.optionalKey(ProjectId),
  toolsFor: Schema.optionalKey(McpServerName),
});
export type McpServerChecksInput = typeof McpServerChecksInput.Type;
export const McpServerChecksResult = Schema.Struct({
  checks: Schema.Array(McpServerCheck),
  tools: Schema.optionalKey(Schema.Array(McpServerTool)),
});
export type McpServerChecksResult = typeof McpServerChecksResult.Type;

export class McpServerCheckError extends Schema.TaggedError<McpServerCheckError>()(
  "McpServerCheckError",
  { message: TrimmedNonEmptyString },
) {}

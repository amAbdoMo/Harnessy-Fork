import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const ReadAloudSettings = Schema.Struct({
  provider: Schema.Literals(["off", "system"]),
  voice: Schema.String.check(Schema.isMaxLength(160)),
  speed: Schema.Number.check(Schema.isBetween({ minimum: 0.7, maximum: 1.5 })),
  language: Schema.String.check(Schema.isMinLength(2), Schema.isMaxLength(16)),
  skipCodeBlocks: Schema.Boolean,
  backgroundPlayback: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
});
export type ReadAloudSettings = typeof ReadAloudSettings.Type;
/** The speeds clients offer, within the settings' range. */
export const READ_ALOUD_SPEEDS = [0.75, 1, 1.25, 1.5] as const;
export const DEFAULT_READ_ALOUD_SETTINGS: ReadAloudSettings = {
  provider: "off",
  voice: "",
  speed: 1,
  language: "auto",
  skipCodeBlocks: true,
  backgroundPlayback: true,
};

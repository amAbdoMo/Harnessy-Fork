import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { compileModsAsync } from "expo/config-plugins";
import { afterEach, describe, expect, it } from "vite-plus/test";

import withAndroidDisableContentCapture from "./withAndroidDisableContentCapture.cjs";

const MAIN_ACTIVITY = `package com.t3tools.t3code

import android.os.Build
import android.os.Bundle

import com.facebook.react.ReactActivity

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(null)
  }

  override fun getMainComponentName(): String = "main"
}
`;

const projectRoots: string[] = [];

afterEach(() => {
  for (const root of projectRoots.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
});

async function prebuildMainActivity(mainActivity = MAIN_ACTIVITY) {
  const projectRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "content-capture-"));
  projectRoots.push(projectRoot);
  const activityPath = NodePath.join(
    projectRoot,
    "android/app/src/main/java/com/t3tools/t3code/MainActivity.kt",
  );
  NodeFS.mkdirSync(NodePath.dirname(activityPath), { recursive: true });
  NodeFS.writeFileSync(activityPath, mainActivity);

  const config = withAndroidDisableContentCapture({
    name: "T3 Code",
    slug: "t3code",
  });
  await compileModsAsync(config, {
    projectRoot,
    platforms: ["android"],
  });
  return NodeFS.readFileSync(activityPath, "utf8");
}

describe("withAndroidDisableContentCapture", () => {
  it("disables ContentCapture on the root decorView after super.onCreate and stays idempotent", async () => {
    const once = await prebuildMainActivity();

    expect(once).toContain("import android.view.View");
    expect(once).toMatch(
      /super\.onCreate\(null\)\s+if \(Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.R\) \{[\s\S]*IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS/,
    );

    const twice = await prebuildMainActivity(once);
    expect(twice).toBe(once);
  });
});

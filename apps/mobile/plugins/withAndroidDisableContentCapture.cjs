const { withMainActivity } = require("expo/config-plugins");

// Tab and back switches toggle large subtrees GONE/VISIBLE; skip Android AiAi ContentCapture walks on traversal.
const CONTENT_CAPTURE_BLOCK = `
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      // Tab and back swaps toggle large subtrees GONE/VISIBLE; skip AiAi ContentCapture walks on traversal.
      window.decorView.importantForContentCapture =
        View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS
    }`;

function insertAfter(contents, anchor, insertion, description) {
  const index = contents.indexOf(anchor);
  if (index === -1) {
    throw new Error(
      `withAndroidDisableContentCapture: could not find ${description} in MainActivity — the Expo template changed; update the plugin anchors.`,
    );
  }
  const end = index + anchor.length;
  return contents.slice(0, end) + insertion + contents.slice(end);
}

module.exports = function withAndroidDisableContentCapture(config) {
  return withMainActivity(config, (nextConfig) => {
    let contents = nextConfig.modResults.contents;
    if (nextConfig.modResults.language !== "kt") {
      throw new Error("withAndroidDisableContentCapture: MainActivity must be Kotlin.");
    }
    if (contents.includes("IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS")) {
      return nextConfig;
    }

    if (!contents.includes("import android.view.View")) {
      contents = insertAfter(
        contents,
        "import android.os.Bundle",
        "\nimport android.view.View",
        "the android.os.Bundle import",
      );
    }

    contents = insertAfter(
      contents,
      "super.onCreate(null)",
      CONTENT_CAPTURE_BLOCK,
      "the super.onCreate call",
    );

    nextConfig.modResults.contents = contents;
    return nextConfig;
  });
};

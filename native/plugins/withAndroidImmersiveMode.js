const { withMainActivity } = require("@expo/config-plugins");
const { mergeContents } = require("@expo/config-plugins/build/utils/generateCode");

function applyImmersiveMode(contents) {
  if (!contents.includes("@generated begin harmonise-immersive-methods") &&
      /override\s+fun\s+onWindowFocusChanged\s*\(/.test(contents)) {
    throw new Error("MainActivity already overrides onWindowFocusChanged; integrate immersive mode manually.");
  }

  const methods = mergeContents({
    src: contents,
    tag: "harmonise-immersive-methods",
    anchor: /class MainActivity\s*:\s*ReactActivity\(\)\s*\{/,
    offset: 1,
    comment: "//",
    newSrc: `  private fun hideSystemBars() {
    val controller = androidx.core.view.WindowCompat.getInsetsController(window, window.decorView)
    controller.systemBarsBehavior = androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    controller.hide(androidx.core.view.WindowInsetsCompat.Type.systemBars())
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) hideSystemBars()
  }`,
  });

  return mergeContents({
    src: methods.contents,
    tag: "harmonise-immersive-on-create",
    anchor: /^\s*super\.onCreate\(null\)\s*$/,
    offset: 1,
    comment: "//",
    newSrc: "    hideSystemBars()",
  }).contents;
}

const withAndroidImmersiveMode = (config) => withMainActivity(config, (mod) => {
  if (mod.modResults.language !== "kt") {
    throw new Error("Android immersive mode requires a Kotlin MainActivity.");
  }
  mod.modResults.contents = applyImmersiveMode(mod.modResults.contents);
  return mod;
});

module.exports = withAndroidImmersiveMode;
module.exports.applyImmersiveMode = applyImmersiveMode;

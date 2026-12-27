import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const plugin = require("./plugins/withAndroidImmersiveMode");
const app = require("./app.json");

describe("Android immersive mode", () => {
  it("generates system bar handling on creation and window focus", () => {
    const activity = `class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(null)
  }
}`;
    const generated = plugin.applyImmersiveMode(activity);
    expect(generated).toContain("WindowInsetsCompat.Type.systemBars()");
    expect(generated).toContain("BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE");
    expect(generated).toMatch(/super\.onCreate\(null\)[\s\S]*hideSystemBars\(\)/);
    expect(generated).toContain("if (hasFocus) hideSystemBars()");
    expect(plugin.applyImmersiveMode(generated)).toBe(generated);
  });

  it("is registered for prebuild and applied to the checked-in activity", () => {
    expect(app.expo.plugins).toContain("./plugins/withAndroidImmersiveMode");
    const activity = readFileSync(require.resolve("./android/app/src/main/java/com/codekrakken/harmonise/MainActivity.kt"), "utf8");
    expect(plugin.applyImmersiveMode(activity)).toBe(activity);
    expect(activity).toContain("WindowInsetsCompat.Type.systemBars()");
  });

  it("fails explicitly if the activity template or focus handling conflicts", () => {
    expect(() => plugin.applyImmersiveMode("class OtherActivity {}")).toThrow();
    expect(() => plugin.applyImmersiveMode("override fun onWindowFocusChanged(hasFocus: Boolean) {}")).toThrow(/already overrides/);
  });
});

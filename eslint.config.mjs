import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/.wxt/**",
      "**/.output/**",
      "**/node_modules/**",
      "coverage/**",
      "target/**",
      "apps/{transcribe,upscaler,voice}/dist/**",
      "apps/{transcribe,upscaler,voice}/src-tauri/gen/**",
      "spikes/**/target/**",
      "spikes/**/.results/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { languageOptions: { globals: { ...globals.browser, ...globals.node } } },
);

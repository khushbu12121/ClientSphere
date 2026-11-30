import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**", "src/db/types.ts"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // Leading underscore = intentionally unused (e.g. fields stripped from API responses).
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-console": "error",
      // `x == null` (null OR undefined) is the only allowed loose comparison.
      eqeqeq: ["error", "always", { null: "ignore" }],
    },
  },
  {
    // Command-line helper scripts: plain Node ESM that is allowed to print.
    files: ["scripts/**/*.mjs"],
    languageOptions: { globals: { process: "readonly", console: "readonly", fetch: "readonly" } },
    rules: { "no-console": "off" },
  },
);

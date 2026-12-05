import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // The Flutter scanner is a self-contained project, not part of the Next
    // build. Its gitignored Gradle output vendors third-party JS assets, and
    // "build/**" above is anchored to this config's directory so it never
    // reached them — linting the whole repo failed on someone else's code.
    "adhel-scanner/build/**",
  ]),
]);

export default eslintConfig;

#!/usr/bin/env node
const fs = require("fs");
const path = require("path");

if (process.env.EAS_BUILD_PROFILE !== "production") {
  process.exit(0);
}

const buildGradlePath = path.join(
  __dirname,
  "..",
  "android",
  "app",
  "build.gradle",
);
if (!fs.existsSync(buildGradlePath)) {
  process.exit(0);
}

let gradle = fs.readFileSync(buildGradlePath, "utf8");
gradle = gradle.replace(
  /applicationId 'com\.gachamap\.app\.dev'/,
  "applicationId 'com.gachamap.app'",
);
const stringsPath = path.join(
  __dirname,
  "..",
  "android",
  "app",
  "src",
  "main",
  "res",
  "values",
  "strings.xml",
);
const strings = fs.readFileSync(stringsPath, "utf8");
const appNamePattern = /(<string\s+name="app_name"[^>]*>)[^<]*(<\/string>)/;
if (!appNamePattern.test(strings)) {
  throw new Error("Missing Android app_name resource for production build");
}
fs.writeFileSync(buildGradlePath, gradle);
fs.writeFileSync(stringsPath, strings.replace(appNamePattern, "$1GachaMap$2"));

console.log(
  "[eas-build-pre-install] production build: applicationId -> com.gachamap.app, name -> GachaMap",
);

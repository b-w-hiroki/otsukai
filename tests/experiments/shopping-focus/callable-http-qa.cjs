"use strict";
// Supplementary transport for an environment that can run the Auth and RTDB
// emulators, but cannot launch the Functions Emulator worker. This is NOT the
// Functions Emulator runtime. Do not substitute it for that release gate.
// Run from an isolated copy of tests/experiments/shopping-focus/, after copying
// candidate/functions/shopping-{callable,command}.js into qa-functions/ and
// installing its dependencies. See firebase.release-qa.json (demo only).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createRequire } = require("node:module");

async function main() {
  assert.equal(process.env.FIREBASE_DATABASE_EMULATOR_HOST, "127.0.0.1:9100");
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:9199");
  assert.equal(process.env.GCLOUD_PROJECT, "demo-otsukai-release-check");
  assert.notEqual(process.env.FIREBASE_DEBUG_MODE, "true");
  assert.equal(process.env.FIREBASE_DEBUG_FEATURES, undefined);
  // The existing QA-only fixture checks this flag; do not enable any debug
  // feature that disables Auth token verification. No real Firebase project.
  process.env.FUNCTIONS_EMULATOR = "true";
  const fixture = path.join(__dirname, "qa-functions", "index.js");
  const requireFixture = createRequire(fixture);
  const express = requireFixture("express");
  const admin = requireFixture("firebase-admin");
  const { shoppingCommand } = requireFixture(fixture);
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb", verify: (req, res, buf) => { req.rawBody = buf; } }));
  app.all("/demo-otsukai-release-check/asia-southeast1/shoppingCommand", shoppingCommand);
  const driver = path.join(__dirname, "callable-emulator-qa.cjs");
  const temporary = path.join(__dirname, `callable-http-driver-${process.pid}.cjs`);
  const original = fs.readFileSync(driver, "utf8");
  const before = "ALL PASS (real Auth/RTDB/Functions Emulator, production handler + Admin SDK transaction, isolated notifications/fault wrapper)";
  const after = "ALL PASS (real Auth/RTDB + official Callable SDK over local HTTP, NOT Functions Emulator runtime; production handler + Admin SDK transaction, isolated notifications/fault wrapper)";
  assert.equal(original.split(before).length, 2, "driver report contract changed");
  let server;
  let temporaryCreated = false;
  try {
    // All test assertions/inputs are identical; change only the final report label.
    fs.writeFileSync(temporary, original.replace(before, after), { flag: "wx" });
    temporaryCreated = true;
    await new Promise((resolve, reject) => {
      server = app.listen(5002, "127.0.0.1", resolve);
      server.once("error", reject);
    });
    console.log("Supplemental local HTTP Callable SDK transport: real Auth+RTDB, NOT Functions Emulator runtime");
    const child = spawn(process.execPath, [temporary, "candidate"], { cwd: __dirname, stdio: "inherit", env: process.env });
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", value => resolve(value ?? 1));
    });
    if (code !== 0) throw new Error(`Callable HTTP QA failed with exit ${code}`);
  } finally {
    if (temporaryCreated) fs.unlinkSync(temporary);
    await admin.app().delete();
    if (server?.listening) await new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
  }
}
main().catch(e => { console.error("QA INCOMPLETE", e); process.exitCode = 1; });

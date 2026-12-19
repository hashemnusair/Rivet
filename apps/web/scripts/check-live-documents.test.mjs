import test from "node:test";
import assert from "node:assert/strict";
import { deployOrderProblem, documentProblem, LIVE_DOCUMENTS } from "./check-live-documents.mjs";

const page = '<!DOCTYPE html><html lang="en" dir="ltr"><head><title>RIVET</title></head><body><main>Gym team</main></body></html>';
// What Production sent for every page on 25 November 2026.
const errorDocument = '<!DOCTYPE html><html data-dpl-id="dpl_x" id="__next_error__"><head><title>Gym team sign-in · RIVET</title></head><body><div hidden=""></div><script src="/_next/static/chunks/webpack.js" async=""></script></body></html>';

test("accepts a server-rendered page", () => {
  assert.equal(documentProblem({ status: 200, body: page }), null);
});

test("rejects a server error even though the body would still load in a browser", () => {
  assert.equal(documentProblem({ status: 500, body: errorDocument }), "answered HTTP 500");
});

test("rejects Next's error document whatever its status", () => {
  assert.match(documentProblem({ status: 200, body: errorDocument }), /error document/);
});

test("rejects a missing page", () => {
  assert.equal(documentProblem({ status: 404, body: page }), "answered HTTP 404");
});

test("does not mistake page text for the error document", () => {
  assert.equal(documentProblem({ status: 200, body: page.replace("Gym team", 'the id="__next_error__" marker') }), null);
});

test("covers every host people sign in on", () => {
  for (const host of ["www.rivetjo.com", "dashboard.rivetjo.com", "app.rivetjo.com", "platform.rivetjo.com"]) {
    assert.ok(LIVE_DOCUMENTS.some((url) => new URL(url).hostname === host), host);
  }
});

test("requires health and an explicitly compatible backend version", () => {
  const report = (extra) => JSON.stringify({ status: "ok", web: "ok", convex: "ok", ...extra });
  assert.equal(deployOrderProblem({ status: 200, body: report({ deployOrder: "in_step", backendVersion: 1 }) }), null);
  assert.equal(deployOrderProblem({ status: 200, body: report({ deployOrder: "backend_ahead", backendVersion: 1 }) }), null);
  assert.match(deployOrderProblem({ status: 200, body: report({ deployOrder: "backend_behind", backendVersion: 2 }) }), /backend is behind/);
  assert.match(deployOrderProblem({ status: 503, body: report({ status: "degraded" }) }), /healthy backend/);
  assert.match(deployOrderProblem({ status: 200, body: report({}) }), /deployment order/);
  assert.match(deployOrderProblem({ status: 503, body: "<html>" }), /without a health report/);
});

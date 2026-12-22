import { test } from "node:test";
import assert from "node:assert/strict";
import { encounterFrame } from "../src/overviewFraming.ts";

test("Earth-centered frame fits actual Earth and asteroid positions without moving them", () => {
  const earth = [0, 0, 0];
  const asteroids = [[0.001, 0.0002, 0], [-0.002, 0.001, 0]];
  const snapshot = JSON.stringify([earth, asteroids]);
  const frame = encounterFrame(asteroids, earth);
  assert.deepEqual(frame.center, [-0.0005, 0.0005, 0]);
  assert.ok(frame.radius < 0.003);
  assert.equal(JSON.stringify([earth, asteroids]), snapshot);
});

test("global frame includes Sun without substituting symbolic coordinates", () => {
  const earth = [1, 0, 0];
  const frame = encounterFrame([[1.002, 0, 0]], earth, [0, 0, 0]);
  assert.deepEqual(frame.center, [0.501, 0, 0]);
  assert.ok(frame.radius > 0.5);
});

test("degenerate and invalid positions handled safely", () => {
  assert.ok(encounterFrame([], [0, 0, 0]).radius > 0);
  assert.throws(() => encounterFrame([[NaN, 0, 0]], [0, 0, 0]));
});

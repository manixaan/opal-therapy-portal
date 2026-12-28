'use strict';

/**
 * The runner records each migration by its number alone. Two files sharing a
 * number, which is what a merge of two branches can produce, make it fail on
 * the second and then refuse to run at all. This catches that before a deploy.
 */

const fs = require('fs');
const path = require('path');

test('no two migrations share a number', () => {
  const seen = new Map();
  const clashes = [];
  for (const file of fs.readdirSync(path.join(__dirname, '..', 'migrations')).filter((f) => /^\d+.*\.sql$/.test(f))) {
    const id = file.match(/^(\d+)/)[1];
    if (seen.has(id)) clashes.push([seen.get(id), file]);
    seen.set(id, file);
  }
  expect(seen.size).toBeGreaterThan(50);
  expect(clashes).toEqual([]);
});

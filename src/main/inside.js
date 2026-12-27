'use strict';
const fs = require('fs');
const path = require('path');

/** True when `target` really sits inside `root`, following symlinks of whatever already exists. */
function isInside(root, target) {
  const real = (p) => {
    let head = path.resolve(p); const tail = [];
    for (;;) {
      try { return path.join(fs.realpathSync(head), ...tail); }
      catch {
        const up = path.dirname(head);
        if (up === head) return path.resolve(p);
        tail.unshift(path.basename(head)); head = up;
      }
    }
  };
  const rel = path.relative(real(root), real(target));
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}

module.exports = { isInside };

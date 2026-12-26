#!/bin/bash
# The setup script of the cloud environment in which Claude works on requests. It isn't run from
# here: paste it into the environment (docs/asking-claude.md, step 3).
# These machines have Node 22 and 24, but the checks run on 26. Without a browser, Claude can't look at its work.
npm install --global n || true
N_PREFIX=/opt/node26 n install 26 || true
npx --yes playwright@1.64.0 install --with-deps chromium webkit || true

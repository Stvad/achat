#!/bin/bash
# $1: a name. $2: the checkout to show.
set -u
export STAGE_SHOTS=/tmp/stage-$1
node scripts/browser/stage.mjs "$1" --at "$2" > "/tmp/$1.log" 2>&1 &
for _ in $(seq 180); do grep -q READY "/tmp/$1.log" && break; sleep 1; done
address=$(grep -o 'http://[^ ]*' "/tmp/$1.log" | head -1)
mkdir -p "out/$1"
for step in scripts/stage-step-*.js; do
  echo "$step $(date +%T)"
  curl -s --max-time 100 "$address" --data-binary @$step | sed 's/^/  /'
done | tee "out/$1/log.txt"
curl -s --data-binary stop "$address"
cp /tmp/stage-"$1"/*/*.png "out/$1/"
grep -v http "/tmp/$1.log" >> "out/$1/log.txt"
true

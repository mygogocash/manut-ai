#!/bin/bash
# Wall time of `vitest run` per package, with a JSON report of every file kept in $OUT/vt. Run from the repo root: OUT=/tmp/pb bash docs/perf-baseline/time-tests.sh
S=${OUT:-/tmp/perf-baseline}
mkdir -p $S/vt
: > $S/vt/wall.tsv
for d in apps/desktop apps/api apps/web apps/phone packages/*; do
  [ -f $d/package.json ] || continue
  grep -q '"test"' $d/package.json || continue
  n=$(basename $d)
  start=$(date +%s.%N 2>/dev/null || date +%s)
  (cd $d && pnpm --config.verify-deps-before-run=false exec vitest run --reporter=json --outputFile=$S/vt/$n.json >/dev/null 2>$S/vt/$n.err)
  rc=$?
  end=$(date +%s.%N 2>/dev/null || date +%s)
  printf "%s\t%s\t%.1f\n" "$d" "$rc" "$(echo "$end - $start" | bc)" >> $S/vt/wall.tsv
done
echo done > $S/vt/finished

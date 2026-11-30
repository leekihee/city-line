#!/bin/sh
# Frame rate of every preset at the given size.  sh tools/perf-all.sh 2560 1440
for q in low medium high ultra; do
  printf "%-7s " $q; Q="q=$q" timeout 150 node tools/perf.mjs ${1:-2560} ${2:-1440} 8 2>&1 | tail -1
done

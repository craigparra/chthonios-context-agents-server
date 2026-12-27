#!/bin/sh
# Adds the tools of the languages named to an image of the agents server, so that it can judge bodies written in them.
#   judge/build.sh BASE TAG py|js|java|rs ...
set -e
[ $# -ge 3 ] || { sed -n '2,3p' "$0" >&2; exit 2; }
cd "$(dirname "$0")"
image=$1
tag=$2
shift 2
for language in "$@"; do
  case "$language" in py|js|java|rs) ;; *) echo "judge/build.sh: no tools are known for $language" >&2; exit 2 ;; esac
done
for language in "$@"; do
  docker build --build-arg BASE="$image" --target "$language" -t "$tag" - < Dockerfile
  image=$tag
done

#!/bin/sh
# Runs a command with one key of the benchmark's key store in its environment. The key is read by its
# name from AWS Systems Manager Parameter Store, where the benchmark's runners keep their keys, and is
# exported as the named variable. A stage names the key in its command for the provider
# (bench/harbor-make-stage.mjs --key-name), so a new key needs no change of code.
#
#   bench/with-stored-key.sh <variable> <name of the key in the store> <command> [arguments]
#   for example: bench/with-stored-key.sh OPENAI_API_KEY /widal-bench/openai-api-key-2026-11-30 /opt/bench/harbor.sh run ...
#
# It prints no key, and the key is on no command line: the AWS command gets only the key's name, and the
# command gets the key in its environment. The region is AWS_REGION, else AWS_DEFAULT_REGION, else
# us-east-1, the region of the benchmark's runners.
set -u
VARIABLE=${1:-}
NAME=${2:-}
if [ $# -lt 3 ]; then
  echo "usage: with-stored-key.sh <variable> <name of the key in the store> <command> [arguments]" >&2
  exit 2
fi
shift 2
case "$VARIABLE" in
  '' | [0-9]* | *[!A-Z0-9_]*) echo "with-stored-key.sh: \"$VARIABLE\" is not the name of a variable (capital letters, digits and _)." >&2; exit 2 ;;
esac
case "$NAME" in
  /*) ;;
  *) echo "with-stored-key.sh: \"$NAME\" is not the name of a key in the store, which starts with /." >&2; exit 2 ;;
esac
REGION=${AWS_REGION:-${AWS_DEFAULT_REGION:-us-east-1}}
VALUE=$(aws ssm get-parameter --region "$REGION" --name "$NAME" --with-decryption --query Parameter.Value --output text) || {
  echo "with-stored-key.sh: no key could be read from $NAME in $REGION." >&2
  exit 1
}
if [ -z "$VALUE" ] || [ "$VALUE" = None ]; then
  echo "with-stored-key.sh: the key stored in $NAME is empty." >&2
  exit 1
fi
export "$VARIABLE=$VALUE"
exec "$@"

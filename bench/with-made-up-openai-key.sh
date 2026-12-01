#!/bin/sh
# Runs a command with a made-up OpenAI API key, for a dry run of a Codex stage: every trial installs Codex and
# its setup in the task's container as in the stage, runs the setup's steps before the session, and its
# session then ends at the first request, which the OpenAI API refuses for the key. No model answers, so
# nothing is spent.
#
#   bench/with-made-up-openai-key.sh <command> [arguments]
#
# Harbor's Codex agent takes OPENAI_API_KEY, or else CODEX_API_KEY, from its environment. This script is the
# last program before Harbor (the stage runner refuses a dry run whose command does not start with it), so the
# made-up key replaces any key in the environment it was given. Every other way to an OpenAI key, account or
# server is taken out of the environment first: a base URL could send the requests to a server that adds a
# real key.
unset CODEX_API_KEY OPENAI_BASE_URL OPENAI_API_BASE OPENAI_ORG_ID OPENAI_ORGANIZATION OPENAI_PROJECT OPENAI_PROJECT_ID AZURE_OPENAI_API_KEY AZURE_OPENAI_ENDPOINT CODEX_HOME
export OPENAI_API_KEY=sk-made-up-key-of-a-dry-run-that-no-model-takes-0000
exec "$@"

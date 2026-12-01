#!/bin/sh
# Runs a command with a made-up Gemini API key, for a dry run of a stage of the Antigravity CLI: every
# trial installs the CLI and its setup in the task's container as in the stage, and its session then ends
# at the first request, which the Gemini API refuses for the key. No model answers, so nothing is spent.
#
#   bench/with-made-up-key.sh <command> [arguments]
#
# Every other way to a key or to a Google account is taken out of the environment first, so that no real
# key can reach the command.
unset GOOGLE_API_KEY GOOGLE_APPLICATION_CREDENTIALS AGY_ADC_AUTH AGY_LLM_GATEWAY_URL GOOGLE_CLOUD_PROJECT
export GEMINI_API_KEY=AIzaMadeUpKeyOfADryRunThatNoModelTakes00
exec "$@"

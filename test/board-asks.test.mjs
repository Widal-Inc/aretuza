// The things a session asks, each once on the decision board: no copy in other words, no "reply done" item.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanAsks } from '../src/ui.mjs'

test('an item that only asks to reply to the session is dropped when there are others', () => {
  assert.deepEqual(cleanAsks([
    'Open the AWS support plans page and choose Change plan, then Basic.',
    'Reply "done" once both accounts show Basic support.',
  ]), ['Open the AWS support plans page and choose Change plan, then Basic.'])
  assert.deepEqual(cleanAsks([
    'Choose the color version to keep: oxblood, forest, midnight or teal.',
    'Tell the session to publish the chosen color version.',
  ]), ['Choose the color version to keep: oxblood, forest, midnight or teal.'])
})

test('a reply item stays when it is the only thing asked', () => {
  assert.deepEqual(cleanAsks(['Reply yes to go on.']), ['Reply yes to go on.'])
})

test('the same thing in other words is listed once', () => {
  assert.deepEqual(cleanAsks([
    'Give the Slack app token so the test can run.',
    'Provide the Slack app token so the test runs on Slack.',
    'give the slack app token so the test can run.',
    'Give the keys for Anthropic and OpenAI.',
  ]), ['Give the Slack app token so the test can run.', 'Give the keys for Anthropic and OpenAI.'])
})

test('different things stay apart', () => {
  const asks = [
    'Put the Slack app token in place so the test can run on Slack.',
    'Give the keys for Anthropic, OpenAI, GitHub and Brex spend.',
    'If test emails sit in ops@ Pending, set Spam message handling to Post suspicious messages.',
  ]
  assert.deepEqual(cleanAsks(asks), asks)
})

test('a real question that starts with say or answer stays', () => {
  const asks = ['say whether to open the pull request or wait', 'give the signing key', 'Tell the session which version to keep.']
  assert.deepEqual(cleanAsks(asks), asks)
})

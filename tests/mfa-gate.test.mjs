import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from './helpers/vite-server.mjs';

/**
 * The MFA gate, rendered for real (SEC-07).
 *
 * The decisions are tested in `mfa.test.mjs` and the schema in `verified-invite.test.mjs`;
 * what this file adds is the only thing a static read cannot show — that the wall renders
 * nothing at all in a workspace where nothing is enrolled, so a demo build and a clinic
 * without MFA are untouched by its existence.
 *
 * It cannot prove the wall *appears*: that needs a verified factor, which needs Supabase.
 * That gap is stated in `docs/SECURITY.md` rather than papered over here.
 */
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
after(async () => { await server.close(); });

const { default: MfaGate } = await server.ssrLoadModule('/src/components/MfaGate.jsx');
const { AuthProvider } = await server.ssrLoadModule('/src/lib/auth-context.jsx');
const el = React.createElement;

const render = (node) => renderToStaticMarkup(el(AuthProvider, null, node));

test('with no factor enrolled the gate renders nothing at all', () => {
  const html = render(el(MfaGate, { clinic: { name: 'Sunrise Clinic' }, role: 'owner', onSignOut: () => {} }));
  assert.equal(html, '', 'a wall with nothing to prove must not exist');
});

test('and it does not throw when the workspace has no clinic or session yet', () => {
  assert.equal(render(el(MfaGate, { clinic: null, role: 'frontdesk' })), '');
  assert.equal(render(el(MfaGate, {})), '');
});

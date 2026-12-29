import test from 'node:test';
import assert from 'node:assert/strict';
import { VeklomOpenAIBrowserDriver } from '../src/openai-driver.mjs';

test('OpenAI BrowserDriver: state() strips paths/queries/credentials to origins', async () => {
  const driver = new VeklomOpenAIBrowserDriver({
    callTool: async (name) => {
      assert.equal(name, 'browser_tabs');
      return {
        tabs: [
          { id: 101, title: 'Feed | LinkedIn', url: 'https://user:secret@www.linkedin.com/sharing/compose?token=xyz', active: true },
          { id: 102, title: 'Blank', url: 'about:blank', active: false },
          { id: 103, title: 'Local', url: 'file:///C:/secret.txt', active: false },
        ],
      };
    },
  });
  const st = await driver.state();
  assert.equal(st.tabs.length, 3);
  assert.equal(st.tabs[0].url, 'https://www.linkedin.com');
  assert.equal(st.tabs[0].active, true);
  assert.equal(st.tabs[1].url, 'about:blank');
  assert.equal(st.tabs[2].url, 'file:');
});

test('OpenAI BrowserDriver: urlPolicy blocks prefix-spoofed origins', () => {
  const driver = new VeklomOpenAIBrowserDriver({
    callTool: async () => ({}),
    allowedOrigins: ['https://www.linkedin.com', 'https://veklom.com'],
  });
  assert.equal(driver.urlPolicy({}, 'https://www.linkedin.com/sharing/compose'), true);
  assert.equal(driver.urlPolicy({}, 'https://www.linkedin.com.evil.test/login'), false);
  assert.equal(driver.urlPolicy({}, 'javascript:alert(1)'), false);
  assert.equal(driver.urlPolicy({}, null), true);
});

test('OpenAI BrowserDriver: read_page() returns BrowserReadV1 & hides passwords', async () => {
  const driver = new VeklomOpenAIBrowserDriver({
    callTool: async () => ({
      visibleText: 'Share your thoughts',
      elements: [
        { id: 'v51', tag: 'div', type: 'contenteditable', label: 'Text editor for creating content' },
        { id: 'v52', tag: 'input', type: 'password', label: 'Password', value: '(password)' },
        { id: 'v53', tag: 'button', type: 'button', label: 'Post' },
      ],
    }),
  });
  const read = await driver.read_page({ filter: 'interactive', tab_id: null });
  assert.equal(read.version, 1);
  assert.equal(read.elements[0].role, 'textbox');
  assert.equal(read.elements[1].value, undefined);
  assert.equal(read.elements[2].role, 'button');
});

test('OpenAI BrowserDriver: type() refuses null target (anti-TOCTOU)', async () => {
  const driver = new VeklomOpenAIBrowserDriver({ callTool: async () => ({}) });
  await assert.rejects(() => driver.type({ text: 'hello', target: null, tab_id: null }), /Refused/);
});

test('OpenAI BrowserDriver: upload_file(grant_id) enforces 0->1 single-use permit', async () => {
  let calls = 0;
  const driver = new VeklomOpenAIBrowserDriver({
    callTool: async (name, args) => {
      calls++;
      assert.equal(name, 'browser_attach_asset');
      assert.equal(args.assetId, 'skies-fragmented-stacks');
      return { ok: true };
    },
  });
  const grantId = driver.issueFileGrant({
    grantId: 'grant-linkedin-001',
    assetId: 'skies-fragmented-stacks',
    platform: 'linkedin',
  });
  const first = await driver.upload_file({ grant_id: grantId });
  assert.deepEqual(first, { version: 1, status: 'completed', effect: 'completed', cleanup: 'completed' });
  const replay = await driver.upload_file({ grant_id: grantId });
  assert.deepEqual(replay, { version: 1, status: 'refused', effect: 'none', cleanup: 'completed' });
  assert.equal(calls, 1);
});

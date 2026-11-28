import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// The rule lives next to the dialog; the dialog itself needs a browser, so the rule is read from source.
const source = fs.readFileSync(new URL('../../src/components/Auth/ChangePasswordModal.jsx', import.meta.url), 'utf8');
const body = source.slice(source.indexOf('export function passwordChangeError'), source.indexOf('function firebaseMessage'));
const passwordChangeError = new Function(`const MIN_LENGTH = 12; ${body.replace('export ', '')}; return passwordChangeError;`)();

test('own password change is checked before it is sent', () => {
  assert.match(passwordChangeError('', 'abcdefghijkl', 'abcdefghijkl'), /נוכחית/);
  assert.match(passwordChangeError('old', 'short', 'short'), /12/);
  assert.match(passwordChangeError('old', 'abcdefghijkl', 'abcdefghijkm'), /זהות/);
  assert.match(passwordChangeError('abcdefghijkl', 'abcdefghijkl', 'abcdefghijkl'), /זהה לנוכחית/);
  assert.equal(passwordChangeError('old', 'abcdefghijkl', 'abcdefghijkl'), '');
});
